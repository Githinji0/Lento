export type ListingType = 'SUBLEASE_ROOM' | 'POOLED_STORAGE';
export type ChukaZone = 'NDAGANI' | 'LOWLAND' | 'MJINI' | 'SLAUGHTER';
export type ManifestStatus = 'PENDING_CHECKOUT' | 'COMPLETED' | 'DISPUTED';

export interface CachedListing {
    listing_id: string;
    owner_name: string;
    listing_type: ListingType;
    zone: ChukaZone;
    daily_rate_kes: number;
    available_from: string;
    available_to: string;
}

export interface LocalManifest {
    manifest_id: string;
    booking_id: string;
    item_description: string;
    checkin_photo_uri: string;
    checkout_photo_uri: string | null;
    checkin_phash: string;
    checkout_phash: string | null;
    hamming_distance: number | null;
    student_sig: string;
    host_sig: string | null;
    status: ManifestStatus;
    updated_at: string;
}

export interface OutboxEvent {
    event_id: string;
    event_type: 'CHECKIN_HANDSHAKE' | 'CHECKOUT_HANDSHAKE';
    payload_json: string;
    created_at: string;
    synced: 0 | 1;
}