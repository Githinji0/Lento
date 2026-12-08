import React, { useCallback, useState } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    FlatList,
    StyleSheet,
    Alert,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { getUnsyncedOutboxEvents } from '../db/database';
import { OutboxEvent } from '../db/types';
import { flushOutboxQueue } from '../sync/outboxWorker';

export default function SyncQueueScreen() {
    const db = useSQLiteContext();
    const [events, setEvents] = useState<OutboxEvent[]>([]);
    const [syncing, setSyncing] = useState(false);

    const loadQueue = useCallback(() => {
        getUnsyncedOutboxEvents(db)
            .then(setEvents)
            .catch(() => setEvents([]));
    }, [db]);

    useFocusEffect(
        useCallback(() => {
            loadQueue();
        }, [loadQueue])
    );

    async function handleManualSync() {
        try {
            setSyncing(true);
            const res = await flushOutboxQueue(db);
            loadQueue();
            if (res.offline) {
                Alert.alert('Offline', 'No network connection detected. Events remain safely queued.');
            } else {
                Alert.alert(
                    'Sync Complete',
                    `Synced ${res.syncedIds.length} event(s). Rejected: ${res.rejectedIds.length}.`
                );
            }
        } catch (err) {
            Alert.alert('Sync Error', String(err));
        } finally {
            setSyncing(false);
        }
    }

    return (
        <View style={styles.container}>
            <TouchableOpacity
                style={styles.syncBtn}
                disabled={syncing}
                onPress={handleManualSync}
            >
                <Text style={styles.btnText}>
                    {syncing ? 'Syncing...' : `Sync Now (${events.length} Pending)`}
                </Text>
            </TouchableOpacity>

            <FlatList
                data={events}
                keyExtractor={(item) => item.event_id}
                contentContainerStyle={styles.list}
                ListEmptyComponent={
                    <Text style={styles.emptyText}>No pending offline events in outbox.</Text>
                }
                renderItem={({ item }) => (
                    <View style={styles.card}>
                        <Text style={styles.typeText}>{item.event_type}</Text>
                        <Text style={styles.metaText}>ID: {item.event_id}</Text>
                        <Text style={styles.metaText}>Queued: {item.created_at}</Text>
                    </View>
                )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#0F172A', padding: 16, gap: 12 },
    syncBtn: {
        backgroundColor: '#059669',
        padding: 14,
        borderRadius: 10,
        alignItems: 'center',
    },
    btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
    list: { gap: 10, paddingBottom: 24 },
    card: {
        backgroundColor: '#1E293B',
        padding: 12,
        borderRadius: 10,
        gap: 4,
        borderWidth: 1,
        borderColor: '#334155',
    },
    typeText: { color: '#F8FAFC', fontWeight: '700', fontSize: 14 },
    metaText: { color: '#CBD5E1', fontSize: 12 },
    emptyText: { color: '#94A3B8', textAlign: 'center', marginTop: 32 },
});