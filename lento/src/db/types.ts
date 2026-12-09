export type CustodyState =
    | 'ESCROW_LOCKED'
    | 'CUSTODY_ACTIVE'
    | 'RELEASED'
    | 'DISPUTED';

export type OutboxEventType =
    | 'CHECKIN_HANDSHAKE'
    | 'CHECKOUT_HANDSHAKE'
    | 'MANIFEST_UPDATE';

export interface CachedListing {
    id: string;
    title: string;
    zone: 'Ndagani' | 'Lowland' | 'Mjini' | 'Slaughter' | string;
    capacity_boxes: number;
    monthly_rate_kes: number;
    cohort_window: string;
    available_from?: string;
    available_to?: string;
    host_name?: string;
    updated_at?: number;
}

export interface LocalManifestRow {
    id: string;
    booking_id: string;
    listing_id: string;
    zone: string;
    custody_state: CustodyState;
    item_hashes_json: string;
    qr_token: string | null;
    updated_at: number;
}

export interface SyncOutboxRow {
    id: string;
    idempotency_key: string;
    event_type: OutboxEventType;
    endpoint: string;
    payload_json: string;
    status: 'PENDING' | 'SYNCED' | 'FAILED';
    attempts: number;
    last_error: string | null;
    created_at: number;
}