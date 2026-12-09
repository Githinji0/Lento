import React, { useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { enqueueOutboxEvent } from '../../db/database';

const API_BASE_URL = (
    process.env.EXPO_PUBLIC_LENTO_API_URL || 'http://192.168.137.1:8000'
).replace(/\/$/, '');

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEV_STUDENT_UUID = '22222222-2222-4222-8222-222222222201';

function normalizeParam(raw: string | string[] | undefined): string {
    if (Array.isArray(raw)) return (raw[0] || '').trim();
    return (raw || '').trim();
}

export default function BookListingScreen() {
    const db = useSQLiteContext();
    const params = useLocalSearchParams<{ listingId?: string | string[] }>();
    const listingId = normalizeParam(params.listingId);

    const [studentId, setStudentId] = useState<string>(DEV_STUDENT_UUID);
    const [phoneNumber, setPhoneNumber] = useState<string>('254712345678');
    const [boxCount, setBoxCount] = useState<string>('3');
    const [startDate, setStartDate] = useState<string>('2026-12-15');
    const [endDate, setEndDate] = useState<string>('2027-01-15');
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [debugLog, setDebugLog] = useState<string>('Ready to submit booking.');

    const appendLog = (line: string) => {
        const stamp = new Date().toISOString().slice(11, 23);
        const entry = `[${stamp}] ${line}`;
        console.log('[LENTO_BOOKING]', entry);
        setDebugLog((prev) => `${prev}\n${entry}`);
    };

    const handleBookAndEscrow = async () => {
        setDebugLog('');
        appendLog(`Checking listingId="${listingId}"`);

        if (!UUID_REGEX.test(listingId)) {
            appendLog(`BLOCKED: listingId is not a valid UUID ("${listingId}")`);
            Alert.alert(
                'Invalid Listing UUID',
                `Expected a 36-char UUID, got "${listingId || '(empty)'}". Return to listings and refresh.`
            );
            return;
        }

        const cleanStudentId = studentId.trim();
        if (cleanStudentId !== '' && !UUID_REGEX.test(cleanStudentId)) {
            appendLog(`BLOCKED: student_id is not a valid UUID ("${cleanStudentId}")`);
            Alert.alert('Invalid Student UUID', 'Enter a valid UUID or leave blank.');
            return;
        }

        const payload = {
            listing_id: listingId,
            student_id: cleanStudentId === '' ? null : cleanStudentId,
            phone_number: phoneNumber.trim(),
            box_count: Math.max(1, Number.parseInt(boxCount, 10) || 1),
            start_date: startDate.trim(),
            end_date: endDate.trim(),
        };

        appendLog(`POST ${API_BASE_URL}/api/v1/bookings`);
        appendLog(`Payload: ${JSON.stringify(payload)}`);

        setSubmitting(true);
        try {
            const response = await fetch(`${API_BASE_URL}/api/v1/bookings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });

            const rawText = await response.text();
            appendLog(`HTTP ${response.status}: ${rawText}`);

            if (!response.ok) {
                Alert.alert('Booking Failed', rawText || `Server returned ${response.status}`);
                return;
            }

            const data = JSON.parse(rawText);
            const bookingId = data.booking_id || data.id;

            if (db && bookingId && UUID_REGEX.test(String(bookingId))) {
                await enqueueOutboxEvent(db, {
                    id: `evt-${Date.now()}`,
                    idempotencyKey: `booking-init-${bookingId}`,
                    eventType: 'MANIFEST_UPDATE',
                    endpoint: '/api/v1/sync/outbox',
                    payload: { booking_id: bookingId, listing_id: listingId },
                });
            }

            Alert.alert('Escrow Initiated', `Booking ID: ${bookingId}`, [
                { text: 'OK', onPress: () => router.back() },
            ]);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            appendLog(`NETWORK ERROR: ${msg}`);
            Alert.alert('Network Error', msg);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <ScrollView style={styles.container} contentContainerStyle={styles.content}>
            <Text style={styles.label}>Listing UUID</Text>
            <Text style={styles.readonlyBox}>{listingId || '(missing)'}</Text>

            <Text style={styles.label}>Student UUID (blank sends null)</Text>
            <TextInput
                style={styles.input}
                value={studentId}
                onChangeText={setStudentId}
                placeholder="22222222-2222-4222-8222-222222222201"
                placeholderTextColor="#64748B"
                autoCapitalize="none"
            />

            <Text style={styles.label}>M-Pesa Phone (2547XXXXXXXX)</Text>
            <TextInput
                style={styles.input}
                value={phoneNumber}
                onChangeText={setPhoneNumber}
                keyboardType="phone-pad"
            />

            <Text style={styles.label}>Storage Boxes</Text>
            <TextInput
                style={styles.input}
                value={boxCount}
                onChangeText={setBoxCount}
                keyboardType="number-pad"
            />

            <Text style={styles.label}>Start Date (YYYY-MM-DD)</Text>
            <TextInput style={styles.input} value={startDate} onChangeText={setStartDate} />

            <Text style={styles.label}>End Date (YYYY-MM-DD)</Text>
            <TextInput style={styles.input} value={endDate} onChangeText={setEndDate} />

            <Pressable
                style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
                onPress={handleBookAndEscrow}
                disabled={submitting}
            >
                {submitting ? (
                    <ActivityIndicator color="#FFFFFF" />
                ) : (
                    <Text style={styles.submitText}>Lock Escrow & Trigger STK Push</Text>
                )}
            </Pressable>

            <View style={styles.logBox}>
                <Text style={styles.logTitle}>Booking Debug Logs</Text>
                <Text style={styles.logText}>{debugLog}</Text>
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#0F172A' },
    content: { padding: 16, paddingBottom: 32 },
    label: { color: '#CBD5E1', fontSize: 13, fontWeight: '600', marginBottom: 6, marginTop: 12 },
    readonlyBox: {
        backgroundColor: '#1E293B',
        color: '#38BDF8',
        padding: 12,
        borderRadius: 8,
        fontSize: 12,
        borderWidth: 1,
        borderColor: '#334155',
    },
    input: {
        backgroundColor: '#1E293B',
        color: '#F8FAFC',
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#334155',
        fontSize: 14,
    },
    submitBtn: {
        backgroundColor: '#0284C7',
        borderRadius: 10,
        paddingVertical: 14,
        alignItems: 'center',
        marginTop: 20,
    },
    submitBtnDisabled: { opacity: 0.6 },
    submitText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
    logBox: {
        marginTop: 20,
        backgroundColor: '#020617',
        borderRadius: 8,
        padding: 12,
        borderWidth: 1,
        borderColor: '#1E293B',
    },
    logTitle: { color: '#38BDF8', fontSize: 12, fontWeight: '700', marginBottom: 6 },
    logText: { color: '#94A3B8', fontSize: 11, fontFamily: 'monospace' },
});