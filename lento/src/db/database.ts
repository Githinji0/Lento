import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import {
    CachedListing,
    LocalManifest,
    OutboxEvent,
} from './types';

export const DB_NAME = 'lento_offline.db';

export async function initLocalDb(db: SQLite.SQLiteDatabase): Promise<void> {
    await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS cached_listings (
      listing_id TEXT PRIMARY KEY NOT NULL,
      owner_name TEXT NOT NULL,
      listing_type TEXT NOT NULL,
      zone TEXT NOT NULL,
      daily_rate_kes REAL NOT NULL,
      available_from TEXT NOT NULL,
      available_to TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_manifests (
      manifest_id TEXT PRIMARY KEY NOT NULL,
      booking_id TEXT NOT NULL,
      item_description TEXT NOT NULL,
      checkin_photo_uri TEXT NOT NULL,
      checkout_photo_uri TEXT,
      checkin_phash TEXT NOT NULL,
      checkout_phash TEXT,
      hamming_distance INTEGER,
      student_sig TEXT NOT NULL,
      host_sig TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING_CHECKOUT',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox_events (
      event_id TEXT PRIMARY KEY NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_outbox_unsynced
      ON outbox_events (synced, created_at);
  `);
}

export async function saveOfflineCheckIn(
    db: SQLite.SQLiteDatabase,
    params: {
        manifestId: string;
        bookingId: string;
        itemDescription: string;
        checkinPhotoUri: string;
        checkinPhash: string;
        studentSig: string;
        hostSig: string;
    }
): Promise<string> {
    const eventId = Crypto.randomUUID();
    const now = new Date().toISOString();

    const eventPayload = {
        eventId,
        manifestId: params.manifestId,
        bookingId: params.bookingId,
        itemDescription: params.itemDescription,
        checkinPhash: params.checkinPhash,
        studentSig: params.studentSig,
        hostSig: params.hostSig,
        recordedAt: now,
    };

    await db.withTransactionAsync(async () => {
        await db.runAsync(
            `INSERT INTO local_manifests (
        manifest_id, booking_id, item_description, checkin_photo_uri,
        checkin_phash, student_sig, host_sig, status, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_CHECKOUT', ?)`,
            [
                params.manifestId,
                params.bookingId,
                params.itemDescription,
                params.checkinPhotoUri,
                params.checkinPhash,
                params.studentSig,
                params.hostSig,
                now,
            ]
        );

        await db.runAsync(
            `INSERT INTO outbox_events (
        event_id, event_type, payload_json, created_at, synced
      ) VALUES (?, 'CHECKIN_HANDSHAKE', ?, ?, 0)`,
            [eventId, JSON.stringify(eventPayload), now]
        );
    });

    return eventId;
}

export async function saveOfflineCheckOut(
    db: SQLite.SQLiteDatabase,
    params: {
        manifestId: string;
        checkoutPhotoUri: string;
        checkoutPhash: string;
        hammingDistance: number;
        tamperThreshold?: number;
    }
): Promise<{ eventId: string; isTampered: boolean }> {
    const eventId = Crypto.randomUUID();
    const now = new Date().toISOString();
    const threshold = params.tamperThreshold ?? 10;
    const isTampered = params.hammingDistance > threshold;
    const nextStatus = isTampered ? 'DISPUTED' : 'COMPLETED';

    await db.withTransactionAsync(async () => {
        await db.runAsync(
            `UPDATE local_manifests
       SET checkout_photo_uri = ?,
           checkout_phash = ?,
           hamming_distance = ?,
           status = ?,
           updated_at = ?
       WHERE manifest_id = ?`,
            [
                params.checkoutPhotoUri,
                params.checkoutPhash,
                params.hammingDistance,
                nextStatus,
                now,
                params.manifestId,
            ]
        );

        await db.runAsync(
            `INSERT INTO outbox_events (
        event_id, event_type, payload_json, created_at, synced
      ) VALUES (?, 'CHECKOUT_HANDSHAKE', ?, ?, 0)`,
            [
                eventId,
                JSON.stringify({
                    eventId,
                    manifestId: params.manifestId,
                    checkoutPhash: params.checkoutPhash,
                    hammingDistance: params.hammingDistance,
                    status: nextStatus,
                    recordedAt: now,
                }),
                now,
            ]
        );
    });

    return { eventId, isTampered };
}

export async function getUnsyncedOutboxEvents(
    db: SQLite.SQLiteDatabase
): Promise<OutboxEvent[]> {
    return db.getAllAsync<OutboxEvent>(
        `SELECT event_id, event_type, payload_json, created_at, synced
     FROM outbox_events
     WHERE synced = 0
     ORDER BY created_at ASC`
    );
}

export async function markEventsSynced(
    db: SQLite.SQLiteDatabase,
    eventIds: string[]
): Promise<void> {
    if (eventIds.length === 0) return;
    const placeholders = eventIds.map(() => '?').join(', ');
    await db.runAsync(
        `UPDATE outbox_events SET synced = 1 WHERE event_id IN (${placeholders})`,
        eventIds
    );
}

export async function getManifestByBooking(
    db: SQLite.SQLiteDatabase,
    bookingId: string
): Promise<LocalManifest | null> {
    return db.getFirstAsync<LocalManifest>(
        `SELECT * FROM local_manifests WHERE booking_id = ? LIMIT 1`,
        [bookingId]
    );
}

export async function upsertCachedListings(
    db: SQLite.SQLiteDatabase,
    listings: CachedListing[]
): Promise<void> {
    await db.withTransactionAsync(async () => {
        for (const item of listings) {
            await db.runAsync(
                `INSERT OR REPLACE INTO cached_listings (
          listing_id, owner_name, listing_type, zone,
          daily_rate_kes, available_from, available_to
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    item.listing_id,
                    item.owner_name,
                    item.listing_type,
                    item.zone,
                    item.daily_rate_kes,
                    item.available_from,
                    item.available_to,
                ]
            );
        }
    });
}