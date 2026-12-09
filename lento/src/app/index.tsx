import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import {
  getCachedListings,
  getUnsyncedOutboxEvents,
  upsertCachedListings,
} from '../db/database';
import type { CachedListing } from '../db/types';

const ZONES = ['All', 'Ndagani', 'Lowland', 'Mjini', 'Slaughter'] as const;

const API_BASE_URL = (
  process.env.EXPO_PUBLIC_LENTO_API_URL || 'http://192.168.137.1:8000'
).replace(/\/$/, '');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FALLBACK_LISTINGS: CachedListing[] = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    title: 'Ndagani Secure Box Locker & Sub-Lease Room',
    zone: 'Ndagani',
    capacity_boxes: 18,
    monthly_rate_kes: 1200,
    cohort_window: 'Dec–Jan Break',
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    title: 'Lowland Ground-Floor Storage Bay',
    zone: 'Lowland',
    capacity_boxes: 24,
    monthly_rate_kes: 950,
    cohort_window: 'Semester Break',
  },
  {
    id: '11111111-1111-4111-8111-111111111103',
    title: 'Mjini Town Dry Store & Studio Sub-Lease',
    zone: 'Mjini',
    capacity_boxes: 12,
    monthly_rate_kes: 1500,
    cohort_window: 'Long Vacation',
  },
  {
    id: '11111111-1111-4111-8111-111111111104',
    title: 'Slaughter Gate Guarded Gear & Box Vault',
    zone: 'Slaughter',
    capacity_boxes: 30,
    monthly_rate_kes: 850,
    cohort_window: 'Dec–Jan Break',
  },
];

export default function HomeScreen() {
  const db = useSQLiteContext();

  const [selectedZone, setSelectedZone] = useState<string>('All');
  const [listings, setListings] = useState<CachedListing[]>([]);
  const [unsyncedCount, setUnsyncedCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<string>('');

  const loadLocalAndRemote = useCallback(
    async (isManualRefresh = false) => {
      if (!db) return;

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        // Purge legacy non-UUID rows (e.g., lst-ndagani-01) so PostgreSQL never receives invalid UUIDs
        await db.runAsync(`DELETE FROM listings_cache WHERE id LIKE 'lst-%'`);

        if (typeof getUnsyncedOutboxEvents === 'function') {
          const pending = await getUnsyncedOutboxEvents(db);
          setUnsyncedCount(Array.isArray(pending) ? pending.length : 0);
        }

        let localRows: CachedListing[] = [];
        if (typeof getCachedListings === 'function') {
          localRows = await getCachedListings(db, selectedZone);
        }

        if (localRows.length === 0 && typeof upsertCachedListings === 'function') {
          await upsertCachedListings(db, FALLBACK_LISTINGS);
          localRows = await getCachedListings(db, selectedZone);
        }

        setListings(localRows);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);

        try {
          const query =
            selectedZone !== 'All'
              ? `?zone=${encodeURIComponent(selectedZone)}`
              : '';
          const res = await fetch(`${API_BASE_URL}/api/v1/listings/match${query}`, {
            signal: controller.signal,
          });

          if (res.ok) {
            const data = await res.json();
            const rawItems: CachedListing[] = Array.isArray(data)
              ? data
              : Array.isArray(data?.items)
                ? data.items
                : [];
            const validItems = rawItems.filter((row) => UUID_REGEX.test(String(row.id)));

            if (validItems.length > 0 && typeof upsertCachedListings === 'function') {
              await upsertCachedListings(db, validItems);
              const refreshed = await getCachedListings(db, selectedZone);
              setListings(refreshed);
              setStatusBanner(`Synced with ${API_BASE_URL}`);
            } else {
              setStatusBanner(`Connected to ${API_BASE_URL}`);
            }
          } else {
            setStatusBanner('Offline cache active (API returned non-200)');
          }
        } catch {
          setStatusBanner('Offline cache active (SQLite WAL)');
        } finally {
          clearTimeout(timer);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [db, selectedZone]
  );

  useFocusEffect(
    useCallback(() => {
      loadLocalAndRemote(false);
    }, [loadLocalAndRemote])
  );

  const renderListing = ({ item }: { item: CachedListing }) => (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.zoneBadge}>{item.zone}</Text>
        <Text style={styles.rateText}>KES {item.monthly_rate_kes}/mo</Text>
      </View>

      <Text style={styles.cardTitle}>{item.title}</Text>
      <Text style={styles.cardMeta}>
        Capacity: {item.capacity_boxes} boxes • Cohort: {item.cohort_window}
      </Text>

      <View style={styles.cardActions}>
        <Pressable
          style={styles.primaryBtn}
          onPress={() =>
            router.push({
              pathname: '/book/[listingId]',
              params: { listingId: item.id },
            })
          }
        >
          <Text style={styles.primaryBtnText}>Book & Escrow</Text>
        </Pressable>

        <Pressable
          style={styles.secondaryBtn}
          onPress={() =>
            router.push({
              pathname: '/inspect/[bookingId]',
              params: { bookingId: item.id },
            })
          }
        >
          <Text style={styles.secondaryBtnText}>QR Custody</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <View>
          <Text style={styles.heading}>Chuka Storage & Sub-Lease</Text>
          <Text style={styles.subtext}>{statusBanner || 'Local-first SQLite store'}</Text>
        </View>

        <Pressable
          style={styles.outboxChip}
          onPress={() => router.push('/sync-queue')}
        >
          <Text style={styles.outboxText}>Outbox ({unsyncedCount})</Text>
        </Pressable>
      </View>

      <View style={styles.zoneRow}>
        {ZONES.map((zone) => {
          const active = selectedZone === zone;
          return (
            <Pressable
              key={zone}
              style={[styles.zoneChip, active && styles.zoneChipActive]}
              onPress={() => setSelectedZone(zone)}
            >
              <Text style={[styles.zoneLabel, active && styles.zoneLabelActive]}>
                {zone}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {loading && listings.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#38BDF8" />
        </View>
      ) : (
        <FlatList
          data={listings}
          keyExtractor={(item) => item.id}
          renderItem={renderListing}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadLocalAndRemote(true)}
              tintColor="#38BDF8"
            />
          }
          ListEmptyComponent={
            <View style={styles.centerBox}>
              <Text style={styles.emptyText}>No cached listings for {selectedZone}.</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F172A', paddingTop: 12 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  heading: { color: '#F8FAFC', fontSize: 18, fontWeight: '700' },
  subtext: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  outboxChip: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  outboxText: { color: '#38BDF8', fontSize: 12, fontWeight: '600' },
  zoneRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  zoneChip: {
    backgroundColor: '#1E293B',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  zoneChipActive: { backgroundColor: '#0284C7' },
  zoneLabel: { color: '#CBD5E1', fontSize: 12, fontWeight: '600' },
  zoneLabelActive: { color: '#FFFFFF' },
  listContent: { paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#334155',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  zoneBadge: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  rateText: { color: '#4ADE80', fontSize: 14, fontWeight: '700' },
  cardTitle: { color: '#F8FAFC', fontSize: 16, fontWeight: '600', marginBottom: 4 },
  cardMeta: { color: '#94A3B8', fontSize: 13, marginBottom: 12 },
  cardActions: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    flex: 1,
    backgroundColor: '#0284C7',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '600', fontSize: 13 },
  secondaryBtn: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#475569',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#E2E8F0', fontWeight: '600', fontSize: 13 },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { color: '#94A3B8', fontSize: 14 },
});