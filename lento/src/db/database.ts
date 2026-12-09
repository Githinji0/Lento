import type { SQLiteDatabase } from 'expo-sqlite';
import type {
    CachedListing,
    LocalManifestRow,
    OutboxEventType,
    SyncOutboxRow,
} from './types';

export type {
    CachedListing,
    LocalManifestRow,
    OutboxEventType,
    SyncOutboxRow,
};

interface PragmaColumnInfo {
    name: string;
}

async function ensureLocalManifestsColumns(db: SQLiteDatabase): Promise<void> {
    const columns = await db.getAllAsync<PragmaColumnInfo>(
        `PRAGMA table_info(local_manifests)`
    );
    const existing = new Set(columns.map((col) => col.name));

    if (!existing.has('booking_id')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN booking_id TEXT NOT NULL DEFAULT '';`
        );
    }
    if (!existing.has('listing_id')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN listing_id TEXT NOT NULL DEFAULT '';`
        );
    }
    if (!existing.has('zone')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN zone TEXT NOT NULL DEFAULT 'Ndagani';`
        );
    }
    if (!existing.has('custody_state')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN custody_state TEXT NOT NULL DEFAULT 'ESCROW_LOCKED';`
        );
    }
    if (!existing.has('item_hashes_json')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN item_hashes_json TEXT NOT NULL DEFAULT '[]';`
        );
    }
    if (!existing.has('qr_token')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN qr_token TEXT;`
        );
    }
    if (!existing.has('updated_at')) {
        await db.execAsync(
            `ALTER TABLE local_manifests ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;`
        );
    }
}

async function ensureSyncOutboxColumns(db: SQLiteDatabase): Promise<void> {
    const columns = await db.getAllAsync<PragmaColumnInfo>(
        `PRAGMA table_info(sync_outbox)`
    );
    const existing = new Set(columns.map((col) => col.name));

    if (!existing.has('idempotency_key')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN idempotency_key TEXT NOT NULL DEFAULT '';`
        );
    }
    if (!existing.has('event_type')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN event_type TEXT NOT NULL DEFAULT 'MANIFEST_UPDATE';`
        );
    }
    if (!existing.has('endpoint')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN endpoint TEXT NOT NULL DEFAULT '/api/v1/sync/outbox';`
        );
    }
    if (!existing.has('payload_json')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}';`
        );
    }
    if (!existing.has('status')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN status TEXT NOT NULL DEFAULT 'PENDING';`
        );
    }
    if (!existing.has('attempts')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;`
        );
    }
    if (!existing.has('last_error')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN last_error TEXT;`
        );
    }
    if (!existing.has('created_at')) {
        await db.execAsync(
            `ALTER TABLE sync_outbox ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;`
        );
    }
}

async function ensureListingsCacheColumns(db: SQLiteDatabase): Promise<void> {
    const columns = await db.getAllAsync<PragmaColumnInfo>(
        `PRAGMA table_info(listings_cache)`
    );
    const existing = new Set(columns.map((col) => col.name));

    if (!existing.has('title')) {
        await db.execAsync(
            `ALTER TABLE listings_cache ADD COLUMN title TEXT NOT NULL DEFAULT '';`
        );
    }
    if (!existing.has('zone')) {
        await db.execAsync(
            `ALTER TABLE listings_cache ADD COLUMN zone TEXT NOT NULL DEFAULT 'Ndagani';`
        );
    }
    if (!existing.has('capacity_boxes')) {
        await db.execAsync(
            `ALTER TABLE listings_cache ADD COLUMN capacity_boxes INTEGER NOT NULL DEFAULT 1;`
        );
    }
    if (!existing.has('monthly_rate_kes')) {
        await db.execAsync(
            `ALTER TABLE listings_cache ADD COLUMN monthly_rate_kes INTEGER NOT NULL DEFAULT 0;`
        );
    }
    if (!existing.has('cohort_window')) {
        await db.execAsync(
            `ALTER TABLE listings_cache ADD COLUMN cohort_window TEXT NOT NULL DEFAULT 'Semester Break';`
        );
    }
    if (!existing.has('updated_at')) {
        await db.execAsync(
            `ALTER TABLE listings_cache ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;`
        );
    }
}

export async function initDatabase(db: SQLiteDatabase): Promise<void> {
    if (!db) return;

    await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS local_manifests (
      id TEXT PRIMARY KEY NOT NULL,
      booking_id TEXT NOT NULL DEFAULT '',
      listing_id TEXT NOT NULL DEFAULT '',
      zone TEXT NOT NULL DEFAULT 'Ndagani',
      custody_state TEXT NOT NULL DEFAULT 'ESCROW_LOCKED',
      item_hashes_json TEXT NOT NULL DEFAULT '[]',
      qr_token TEXT,
      updated_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sync_outbox (
      id TEXT PRIMARY KEY NOT NULL,
      idempotency_key TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL DEFAULT 'MANIFEST_UPDATE',
      endpoint TEXT NOT NULL DEFAULT '/api/v1/sync/outbox',
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'PENDING',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS listings_cache (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      zone TEXT NOT NULL DEFAULT 'Ndagani',
      capacity_boxes INTEGER NOT NULL DEFAULT 1,
      monthly_rate_kes INTEGER NOT NULL DEFAULT 0,
      cohort_window TEXT NOT NULL DEFAULT 'Semester Break',
      updated_at INTEGER NOT NULL DEFAULT 0
    );
  `);

    await ensureLocalManifestsColumns(db);
    await ensureSyncOutboxColumns(db);
    await ensureListingsCacheColumns(db);

    await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_local_manifests_booking
      ON local_manifests (booking_id);
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_created
      ON sync_outbox (status, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_listings_cache_zone
      ON listings_cache (zone);
  `);
}

export async function enqueueOutboxEvent(
    db: SQLiteDatabase,
    params: {
        id: string;
        idempotencyKey: string;
        eventType: OutboxEventType;
        endpoint: string;
        payload: Record<string, unknown>;
    }
): Promise<void> {
    if (!db) return;

    await db.runAsync(
        `INSERT OR IGNORE INTO sync_outbox (
      id, idempotency_key, event_type, endpoint, payload_json, status, attempts, created_at
    ) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?)`,
        [
            params.id,
            params.idempotencyKey,
            params.eventType,
            params.endpoint,
            JSON.stringify(params.payload),
            Date.now(),
        ]
    );
}

export async function getUnsyncedOutboxEvents(
    db: SQLiteDatabase
): Promise<SyncOutboxRow[]> {
    if (!db) return [];

    return db.getAllAsync<SyncOutboxRow>(
        `SELECT * FROM sync_outbox
     WHERE status != 'SYNCED'
     ORDER BY created_at ASC`
    );
}

export async function upsertCachedListings(
    db: SQLiteDatabase,
    listings: CachedListing[]
): Promise<void> {
    if (!db || !Array.isArray(listings) || listings.length === 0) return;

    const now = Date.now();
    for (const item of listings) {
        await db.runAsync(
            `INSERT OR REPLACE INTO listings_cache (
        id, title, zone, capacity_boxes, monthly_rate_kes, cohort_window, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                item.id,
                item.title,
                item.zone,
                Number(item.capacity_boxes) || 1,
                Number(item.monthly_rate_kes) || 0,
                item.cohort_window || 'Semester Break',
                now,
            ]
        );
    }
}

export async function getCachedListings(
    db: SQLiteDatabase,
    zoneFilter?: string
): Promise<CachedListing[]> {
    if (!db) return [];

    if (zoneFilter && zoneFilter !== 'All') {
        return db.getAllAsync<CachedListing>(
            `SELECT * FROM listings_cache WHERE zone = ? ORDER BY updated_at DESC`,
            [zoneFilter]
        );
    }

    return db.getAllAsync<CachedListing>(
        `SELECT * FROM listings_cache ORDER BY updated_at DESC`
    );
}