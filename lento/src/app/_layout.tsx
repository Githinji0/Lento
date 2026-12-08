import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { DB_NAME, initLocalDb } from '../db/database';

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName={DB_NAME} onInit={initLocalDb}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: '#111827' },
          headerTintColor: '#F9FAFB',
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Lento' }} />
        <Stack.Screen name="inspect/[bookingId]" options={{ title: 'Offline Handshake' }} />
        <Stack.Screen name="sync-queue" options={{ title: 'Offline Sync Queue' }} />
      </Stack>
    </SQLiteProvider>
  );
}