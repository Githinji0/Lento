import type { SQLiteDatabase } from 'expo-sqlite';
import NetInfo from '@react-native-community/netinfo';
import type { SyncOutboxRow } from '../db/database';

const API_BASE_URL = (
    process.env.EXPO_PUBLIC_LENTO_API_URL || 'http://192.168.137.1:8000'
).replace(/\/$/, '');

let isFlushing = false;

export async function flushOutboxBatch(db: SQLiteDatabase): Promise<number> {
    if (!db || isFlushing) return 0;
    isFlushing = true;

    try {
        const pendingRows = await db.getAllAsync<SyncOutboxRow>(
            `SELECT * FROM sync_outbox
       WHERE status = 'PENDING' AND attempts < 10
       ORDER BY created_at ASC
       LIMIT 25`
        );

        if (!pendingRows || pendingRows.length === 0) {
            return 0;
        }

        const batchPayload = pendingRows.map((row) => ({
            id: row.id,
            idempotency_key: row.idempotency_key,
            event_type: row.event_type,
            payload: JSON.parse(row.payload_json),
            created_at: row.created_at,
        }));

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);

        try {
            const response = await fetch(`${API_BASE_URL}/api/v1/sync/outbox`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ events: batchPayload }),
                signal: controller.signal,
            });

            if (!response.ok) {
                const errText = await response.text().catch(() => `HTTP ${response.status}`);
                for (const row of pendingRows) {
                    await db.runAsync(
                        `UPDATE sync_outbox
             SET attempts = attempts + 1, last_error = ?
             WHERE id = ?`,
                        [errText.slice(0, 240), row.id]
                    );
                }
                return 0;
            }

            for (const row of pendingRows) {
                await db.runAsync(
                    `UPDATE sync_outbox
           SET status = 'SYNCED', attempts = attempts + 1, last_error = NULL
           WHERE id = ?`,
                    [row.id]
                );
            }

            return pendingRows.length;
        } finally {
            clearTimeout(timeoutId);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : 'Network flush failed';
        await db
            .runAsync(
                `UPDATE sync_outbox
         SET attempts = attempts + 1, last_error = ?
         WHERE status = 'PENDING'`,
                [message.slice(0, 240)]
            )
            .catch(() => { });
        return 0;
    } finally {
        isFlushing = false;
    }
}

export function subscribeToConnectivitySync(db: SQLiteDatabase): () => void {
    if (!db) {
        return () => { };
    }

    const unsubscribe = NetInfo.addEventListener((state) => {
        if (state.isConnected) {
            flushOutboxBatch(db).catch(() => { });
        }
    });

    return unsubscribe;
}