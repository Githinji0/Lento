import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { initDatabase } from '../db/database';
import { flushOutboxBatch, subscribeToConnectivitySync } from '../sync/outboxWorker';

function OutboxSyncBridge() {
  const db = useSQLiteContext();

  useEffect(() => {
    if (!db) return;

    if (typeof flushOutboxBatch === 'function') {
      flushOutboxBatch(db).catch(() => { });
    }

    const unsubscribe =
      typeof subscribeToConnectivitySync === 'function'
        ? subscribeToConnectivitySync(db)
        : undefined;

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [db]);

  return null;
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="lento.db" onInit={initDatabase}>
      <OutboxSyncBridge />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: '#0F172A' },
          headerTintColor: '#F8FAFC',
          contentStyle: { backgroundColor: '#0F172A' },
        }}
      >
        <Stack.Screen
          name="index"
          options={{ title: 'Lento — Chuka Storage & Sub-Lease' }}
        />
        <Stack.Screen
          name="book/[listingId]"
          options={{ title: 'Book & M-Pesa Escrow' }}
        />
        <Stack.Screen
          name="inspect/[bookingId]"
          options={{ title: 'Offline QR Custody Handover' }}
        />
        <Stack.Screen
          name="sync-queue"
          options={{ title: 'Offline Sync Outbox' }}
        />
      </Stack>
    </SQLiteProvider>
  );
}