import NetInfo from '@react-native-community/netinfo';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getUnsyncedOutboxEvents, markEventsSynced } from '../db/database';

export interface SyncBatchResult {
    syncedIds: string[];
    rejectedIds: string[];
    offline: boolean;
}

const DEFAULT_API_BASE_URL =
    process.env.EXPO_PUBLIC_LENTO_API_URL ?? 'http://10.0.2.2:8000';

export async function flushOutboxQueue(
    db: SQLiteDatabase,
    apiBaseUrl: string = DEFAULT_API_BASE_URL
): Promise<SyncBatchResult> {
    const net = await NetInfo.fetch();
    if (!net.isConnected || net.isInternetReachable === false) {
        return { syncedIds: [], rejectedIds: [], offline: true };
    }

    const pending = await getUnsyncedOutboxEvents(db);
    if (pending.length === 0) {
        return { syncedIds: [], rejectedIds: [], offline: false };
    }

    const eventsPayload = pending.map((row) => ({
        event_id: row.event_id,
        event_type: row.event_type,
        created_at: row.created_at,
        payload: JSON.parse(row.payload_json),
    }));

    const response = await fetch(`${apiBaseUrl}/api/v1/sync/outbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: eventsPayload }),
    });

    if (!response.ok) {
        throw new Error(`Outbox sync failed with HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
        accepted_event_ids: string[];
        rejected_event_ids?: string[];
    };

    const accepted = data.accepted_event_ids ?? [];
    await markEventsSynced(db, accepted);

    return {
        syncedIds: accepted,
        rejectedIds: data.rejected_event_ids ?? [],
        offline: false,
    };
}

export function subscribeToConnectivitySync(
    db: SQLiteDatabase,
    onSynced?: (result: SyncBatchResult) => void
): () => void {
    let inFlight = false;

    const unsubscribe = NetInfo.addEventListener(async (state) => {
        if (!state.isConnected || state.isInternetReachable === false || inFlight) {
            return;
        }
        inFlight = true;
        try {
            const result = await flushOutboxQueue(db);
            if (result.syncedIds.length > 0 && onSynced) {
                onSynced(result);
            }
        } catch {
            // Leave rows synced = 0 for retry on next connectivity change or manual flush
        } finally {
            inFlight = false;
        }
    });

    return unsubscribe;
}