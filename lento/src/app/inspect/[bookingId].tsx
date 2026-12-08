import React, { useEffect, useRef, useState } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    Alert,
    Image,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import * as Crypto from 'expo-crypto';
import {
    computeBagPhash,
    hammingDistance,
    persistEvidencePhoto,
} from '../../crypto/phash';
import {
    createSignedQrEnvelope,
    HandoverPayload,
    verifySignedQrEnvelope,
} from '../../crypto/keys';
import {
    getManifestByBooking,
    saveOfflineCheckIn,
    saveOfflineCheckOut,
} from '../../db/database';
import { LocalManifest } from '../../db/types';

export default function InspectBookingScreen() {
    const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
    const db = useSQLiteContext();
    const cameraRef = useRef<CameraView | null>(null);

    const [permission, requestPermission] = useCameraPermissions();
    const [existingManifest, setExistingManifest] = useState<LocalManifest | null>(null);
    const [signerRole, setSignerRole] = useState<'STUDENT' | 'HOST'>('STUDENT');
    const [itemDescription, setItemDescription] = useState('4x6 Mattress + 6kg Gas + Bag');

    const [photoUri, setPhotoUri] = useState<string | null>(null);
    const [computedHash, setComputedHash] = useState<string | null>(null);
    const [qrValue, setQrValue] = useState<string | null>(null);
    const [scannerOpen, setScannerOpen] = useState(false);
    const [busy, setBusy] = useState(false);

    const stage: 'CHECKIN' | 'CHECKOUT' = existingManifest ? 'CHECKOUT' : 'CHECKIN';

    useEffect(() => {
        if (!bookingId) return;
        getManifestByBooking(db, bookingId).then((row) => {
            setExistingManifest(row);
            if (row?.item_description) {
                setItemDescription(row.item_description);
            }
        });
    }, [db, bookingId]);

    async function handleCaptureAndHash() {
        if (!permission?.granted) {
            const res = await requestPermission();
            if (!res.granted) {
                Alert.alert('Camera Permission Required', 'Grant camera access to photograph luggage.');
                return;
            }
        }
        if (!cameraRef.current || !bookingId) return;

        try {
            setBusy(true);
            const shot = await cameraRef.current.takePictureAsync({ quality: 0.7 });
            if (!shot?.uri) return;

            const manifestId = existingManifest?.manifest_id ?? Crypto.randomUUID();
            const savedUri = await persistEvidencePhoto(
                shot.uri,
                manifestId,
                stage === 'CHECKIN' ? 'checkin' : 'checkout'
            );
            const phash = await computeBagPhash(savedUri);

            setPhotoUri(savedUri);
            setComputedHash(phash);

            const payload: HandoverPayload = {
                protocol: 'LENTO_V1',
                bookingId,
                manifestId,
                action: stage,
                phash,
                itemDescription,
                signerRole,
                ts: Date.now(),
            };

            const signedQr = await createSignedQrEnvelope(payload);
            setQrValue(signedQr);
        } catch (err) {
            Alert.alert('Capture Error', String(err));
        } finally {
            setBusy(false);
        }
    }

    async function handleBarcodeScanned({ data }: { data: string }) {
        setScannerOpen(false);
        if (!bookingId) return;

        const verification = verifySignedQrEnvelope(data);
        if (!verification.valid || !verification.envelope) {
            Alert.alert('Verification Failed', verification.error ?? 'Untrusted QR code');
            return;
        }

        const peer = verification.envelope;
        const activePhash = computedHash ?? peer.payload.phash;
        const activePhoto = photoUri ?? '';

        try {
            setBusy(true);

            if (stage === 'CHECKIN') {
                const localSig = qrValue
                    ? (JSON.parse(qrValue).signatureBase64 as string)
                    : peer.signatureBase64;
                const studentSig =
                    peer.payload.signerRole === 'STUDENT' ? peer.signatureBase64 : localSig;
                const hostSig =
                    peer.payload.signerRole === 'HOST' ? peer.signatureBase64 : localSig;

                await saveOfflineCheckIn(db, {
                    manifestId: peer.payload.manifestId,
                    bookingId,
                    itemDescription: peer.payload.itemDescription || itemDescription,
                    checkinPhotoUri: activePhoto,
                    checkinPhash: activePhash,
                    studentSig,
                    hostSig,
                });

                Alert.alert(
                    'Offline Check-In Saved',
                    `Verified signature & queued sync event.\npHash: ${activePhash}`
                );
            } else if (existingManifest) {
                const dist = hammingDistance(existingManifest.checkin_phash, activePhash);
                const result = await saveOfflineCheckOut(db, {
                    manifestId: existingManifest.manifest_id,
                    checkoutPhotoUri: activePhoto,
                    checkoutPhash: activePhash,
                    hammingDistance: dist,
                });

                Alert.alert(
                    result.isTampered ? 'Tamper Alert — Flagged for Review' : 'Offline Check-Out Verified',
                    `Hamming distance: ${dist} bits\nStatus: ${result.isTampered ? 'DISPUTED' : 'COMPLETED'
                    }`
                );
            }

            const refreshed = await getManifestByBooking(db, bookingId);
            setExistingManifest(refreshed);
        } catch (err) {
            Alert.alert('Save Error', String(err));
        } finally {
            setBusy(false);
        }
    }

    return (
        <ScrollView contentContainerStyle={styles.container}>
            <Text style={styles.heading}>
                Booking: {bookingId} • Mode: {stage}
            </Text>

            <View style={styles.row}>
                {(['STUDENT', 'HOST'] as const).map((role) => (
                    <TouchableOpacity
                        key={role}
                        style={[styles.roleBtn, signerRole === role && styles.roleBtnActive]}
                        onPress={() => setSignerRole(role)}
                    >
                        <Text style={styles.btnText}>Role: {role}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            <TextInput
                style={styles.input}
                value={itemDescription}
                onChangeText={setItemDescription}
                placeholder="Luggage / room items"
                placeholderTextColor="#9CA3AF"
            />

            {!scannerOpen ? (
                <View style={styles.cameraBox}>
                    <CameraView ref={cameraRef} style={styles.camera} facing="back" />
                </View>
            ) : (
                <View style={styles.cameraBox}>
                    <CameraView
                        style={styles.camera}
                        facing="back"
                        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                        onBarcodeScanned={handleBarcodeScanned}
                    />
                </View>
            )}

            <View style={styles.row}>
                <TouchableOpacity
                    style={styles.primaryBtn}
                    disabled={busy}
                    onPress={handleCaptureAndHash}
                >
                    <Text style={styles.btnText}>
                        {busy ? 'Processing...' : '1. Capture & Sign QR'}
                    </Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.secondaryBtn}
                    disabled={busy}
                    onPress={() => setScannerOpen((prev) => !prev)}
                >
                    <Text style={styles.btnText}>
                        {scannerOpen ? 'Close Scanner' : '2. Scan Counter-QR'}
                    </Text>
                </TouchableOpacity>
            </View>

            {photoUri && (
                <View style={styles.card}>
                    <Image source={{ uri: photoUri }} style={styles.preview} />
                    <Text style={styles.meta}>64-bit pHash: {computedHash}</Text>
                </View>
            )}

            {qrValue && (
                <View style={styles.qrCard}>
                    <Text style={styles.qrTitle}>Show QR to Counter-Party (Offline)</Text>
                    <QRCode value={qrValue} size={200} />
                </View>
            )}

            {existingManifest && (
                <View style={styles.card}>
                    <Text style={styles.meta}>Stored Status: {existingManifest.status}</Text>
                    <Text style={styles.meta}>Check-In pHash: {existingManifest.checkin_phash}</Text>
                    {existingManifest.hamming_distance !== null && (
                        <Text style={styles.meta}>
                            Hamming Distance: {existingManifest.hamming_distance}
                        </Text>
                    )}
                </View>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { padding: 16, backgroundColor: '#0F172A', gap: 12 },
    heading: { color: '#F8FAFC', fontSize: 16, fontWeight: '700' },
    row: { flexDirection: 'row', gap: 10 },
    roleBtn: {
        flex: 1,
        padding: 10,
        borderRadius: 8,
        backgroundColor: '#1E293B',
        alignItems: 'center',
    },
    roleBtnActive: { backgroundColor: '#047857' },
    input: {
        backgroundColor: '#1E293B',
        color: '#F8FAFC',
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#334155',
    },
    cameraBox: { height: 240, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' },
    camera: { flex: 1 },
    primaryBtn: {
        flex: 1,
        backgroundColor: '#2563EB',
        padding: 12,
        borderRadius: 8,
        alignItems: 'center',
    },
    secondaryBtn: {
        flex: 1,
        backgroundColor: '#D97706',
        padding: 12,
        borderRadius: 8,
        alignItems: 'center',
    },
    btnText: { color: '#FFFFFF', fontWeight: '600' },
    card: { backgroundColor: '#1E293B', padding: 12, borderRadius: 10, gap: 6 },
    preview: { width: '100%', height: 140, borderRadius: 8 },
    meta: { color: '#E2E8F0', fontSize: 13 },
    qrCard: {
        backgroundColor: '#FFFFFF',
        padding: 16,
        borderRadius: 12,
        alignItems: 'center',
        gap: 10,
    },
    qrTitle: { color: '#0F172A', fontWeight: '700' },
});