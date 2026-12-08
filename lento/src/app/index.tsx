import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  FlatList,
} from 'react-native';
import { Link, router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { getUnsyncedOutboxEvents } from '../db/database';
import { CachedListing } from '../db/types';

const SAMPLE_LISTINGS: CachedListing[] = [
  {
    listing_id: 'LENTO-NDG-101',
    owner_name: 'Ndagani Gate B Store #4',
    listing_type: 'POOLED_STORAGE',
    zone: 'NDAGANI',
    daily_rate_kes: 60,
    available_from: '2026-12-12',
    available_to: '2027-01-08',
  },
  {
    listing_id: 'LENTO-LWL-204',
    owner_name: 'Lowland Annex Room B2',
    listing_type: 'SUBLEASE_ROOM',
    zone: 'LOWLAND',
    daily_rate_kes: 180,
    available_from: '2026-12-15',
    available_to: '2027-01-10',
  },
  {
    listing_id: 'LENTO-MJN-019',
    owner_name: 'Mjini Safe Locker Hub',
    listing_type: 'POOLED_STORAGE',
    zone: 'MJINI',
    daily_rate_kes: 50,
    available_from: '2026-12-10',
    available_to: '2027-01-05',
  },
];

export default function HomeScreen() {
  const db = useSQLiteContext();
  const [bookingCode, setBookingCode] = useState('BK-CHUKA-001');
  const [pendingCount, setPendingCount] = useState(0);

  const refreshQueueCount = useCallback(() => {
    getUnsyncedOutboxEvents(db)
      .then((rows) => setPendingCount(rows.length))
      .catch(() => setPendingCount(0));
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      refreshQueueCount();
    }, [refreshQueueCount])
  );

  function openInspection(id: string) {
    const trimmed = id.trim() || 'BK-CHUKA-001';
    router.push(`/inspect/${encodeURIComponent(trimmed)}`);
  }

  return (
    <View style={styles.container}>
      <View style={styles.headerCard}>
        <Text style={styles.title}>Lento</Text>
        <Text style={styles.subtitle}>
          Offline-First Dead-Season Storage & Sub-Lease • Chuka
        </Text>

        <View style={styles.row}>
          <TextInput
            style={styles.input}
            value={bookingCode}
            onChangeText={setBookingCode}
            placeholder="Booking ID (e.g. BK-CHUKA-001)"
            placeholderTextColor="#9CA3AF"
          />
          <TouchableOpacity
            style={styles.inspectBtn}
            onPress={() => openInspection(bookingCode)}
          >
            <Text style={styles.btnText}>Inspect</Text>
          </TouchableOpacity>
        </View>

        <Link href="/sync-queue" style={styles.queueLink}>
          Pending Offline Outbox Events: {pendingCount} (View Queue)
        </Link>
      </View>

      <Text style={styles.sectionTitle}>Sample Chuka Zone Slots</Text>

      <FlatList
        data={SAMPLE_LISTINGS}
        keyExtractor={(item) => item.listing_id}
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.listingCard}
            onPress={() => openInspection(item.listing_id)}
          >
            <View style={styles.listingTop}>
              <Text style={styles.listingTitle}>{item.owner_name}</Text>
              <Text style={styles.rateText}>KES {item.daily_rate_kes}/day</Text>
            </View>
            <Text style={styles.metaText}>
              Zone: {item.zone} • Type: {item.listing_type}
            </Text>
            <Text style={styles.metaText}>
              Window: {item.available_from} → {item.available_to}
            </Text>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F172A', padding: 16, gap: 14 },
  headerCard: {
    backgroundColor: '#1E293B',
    padding: 16,
    borderRadius: 12,
    gap: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  title: { color: '#F8FAFC', fontSize: 22, fontWeight: '700' },
  subtitle: { color: '#94A3B8', fontSize: 13 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  input: {
    flex: 1,
    backgroundColor: '#0F172A',
    color: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#475569',
  },
  inspectBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 8,
  },
  btnText: { color: '#FFFFFF', fontWeight: '600' },
  queueLink: { color: '#38BDF8', fontSize: 13, fontWeight: '600', marginTop: 2 },
  sectionTitle: { color: '#E2E8F0', fontSize: 15, fontWeight: '700' },
  listContent: { gap: 10, paddingBottom: 24 },
  listingCard: {
    backgroundColor: '#1E293B',
    padding: 14,
    borderRadius: 10,
    gap: 4,
    borderWidth: 1,
    borderColor: '#334155',
  },
  listingTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  listingTitle: { color: '#F8FAFC', fontSize: 15, fontWeight: '600' },
  rateText: { color: '#34D399', fontSize: 14, fontWeight: '700' },
  metaText: { color: '#CBD5E1', fontSize: 12 },
});