import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';
import { decodeUTF8, encodeBase64, decodeBase64 } from 'tweetnacl-util';

const SECRET_KEY_ALIAS = 'lento_ed25519_sk_v1';

export interface HandoverPayload {
    protocol: 'LENTO_V1';
    bookingId: string;
    manifestId: string;
    action: 'CHECKIN' | 'CHECKOUT';
    phash: string;
    itemDescription: string;
    signerRole: 'STUDENT' | 'HOST';
    ts: number;
}

export interface SignedQrEnvelope {
    payload: HandoverPayload;
    signatureBase64: string;
    publicKeyBase64: string;
}

export async function getOrCreateSigningKeyPair(): Promise<nacl.SignKeyPair> {
    const existing = await SecureStore.getItemAsync(SECRET_KEY_ALIAS);
    if (existing) {
        return nacl.sign.keyPair.fromSecretKey(decodeBase64(existing));
    }
    const generated = nacl.sign.keyPair();
    await SecureStore.setItemAsync(SECRET_KEY_ALIAS, encodeBase64(generated.secretKey));
    return generated;
}

export async function getLocalPublicKeyBase64(): Promise<string> {
    const pair = await getOrCreateSigningKeyPair();
    return encodeBase64(pair.publicKey);
}

export async function createSignedQrEnvelope(
    payload: HandoverPayload
): Promise<string> {
    const pair = await getOrCreateSigningKeyPair();
    const canonicalMessage = JSON.stringify(payload);
    const detachedSig = nacl.sign.detached(
        decodeUTF8(canonicalMessage),
        pair.secretKey
    );

    const envelope: SignedQrEnvelope = {
        payload,
        signatureBase64: encodeBase64(detachedSig),
        publicKeyBase64: encodeBase64(pair.publicKey),
    };

    return JSON.stringify(envelope);
}

export function verifySignedQrEnvelope(rawQrText: string): {
    valid: boolean;
    envelope: SignedQrEnvelope | null;
    error?: string;
} {
    try {
        const parsed = JSON.parse(rawQrText) as SignedQrEnvelope;
        if (
            !parsed ||
            parsed.payload?.protocol !== 'LENTO_V1' ||
            !parsed.signatureBase64 ||
            !parsed.publicKeyBase64
        ) {
            return { valid: false, envelope: null, error: 'Malformed Lento QR payload' };
        }

        const messageBytes = decodeUTF8(JSON.stringify(parsed.payload));
        const sigBytes = decodeBase64(parsed.signatureBase64);
        const pubKeyBytes = decodeBase64(parsed.publicKeyBase64);

        const isAuthentic = nacl.sign.detached.verify(
            messageBytes,
            sigBytes,
            pubKeyBytes
        );

        if (!isAuthentic) {
            return {
                valid: false,
                envelope: parsed,
                error: 'Signature mismatch payload may have been altered',
            };
        }

        return { valid: true, envelope: parsed };
    } catch {
        return { valid: false, envelope: null, error: 'Invalid JSON in scanned QR code' };
    }
}