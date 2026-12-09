from contextlib import contextmanager
from typing import Iterator

import psycopg

from .config import get_settings

SCHEMA_SQL = """
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS listings (
    listing_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_name VARCHAR(120) NOT NULL,
    listing_type VARCHAR(20) NOT NULL CHECK (listing_type IN ('SUBLEASE_ROOM', 'POOLED_STORAGE')),
    zone VARCHAR(30) NOT NULL CHECK (zone IN ('NDAGANI', 'LOWLAND', 'MJINI', 'SLAUGHTER')),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    capacity_units INT NOT NULL DEFAULT 1,
    daily_rate_kes NUMERIC(8,2) NOT NULL,
    available_period DATERANGE NOT NULL,
    caretaker_approved BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS sublease_bookings (
    booking_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    listing_id UUID NOT NULL REFERENCES listings(listing_id),
    tenant_phone VARCHAR(20) NOT NULL,
    booking_period DATERANGE NOT NULL,
    total_amount_kes NUMERIC(10,2) NOT NULL,
    mpesa_receipt VARCHAR(40),
    escrow_state VARCHAR(25) NOT NULL DEFAULT 'INITIATED',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT prevent_overlapping_subleases
        EXCLUDE USING gist (
            listing_id WITH =,
            booking_period WITH &&
        ) WHERE (escrow_state IN ('INITIATED', 'ESCROW_LOCKED', 'CUSTODY_ACTIVE'))
);

CREATE TABLE IF NOT EXISTS synced_outbox_events (
    event_id UUID PRIMARY KEY,
    event_type VARCHAR(30) NOT NULL,
    payload_json JSONB NOT NULL,
    client_created_at TIMESTAMPTZ NOT NULL,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
"""

SEED_SQL = """
INSERT INTO listings (
    listing_id, owner_name, listing_type, zone, latitude, longitude,
    capacity_units, daily_rate_kes, available_period, caretaker_approved
)
SELECT * FROM (
    VALUES
        (
            '11111111-1111-1111-1111-111111111101'::uuid,
            'Ndagani Gate B Store #4',
            'POOLED_STORAGE',
            'NDAGANI',
            -0.3214,
            37.6581,
            25,
            60.00,
            '[2026-12-12, 2027-01-09)'::daterange,
            TRUE
        ),
        (
            '11111111-1111-1111-1111-111111111102'::uuid,
            'Lowland Annex Room B2',
            'SUBLEASE_ROOM',
            'LOWLAND',
            -0.3268,
            37.6552,
            1,
            180.00,
            '[2026-12-15, 2027-01-11)'::daterange,
            TRUE
        ),
        (
            '11111111-1111-1111-1111-111111111103'::uuid,
            'Mjini Safe Locker Hub',
            'POOLED_STORAGE',
            'MJINI',
            -0.3335,
            37.6459,
            40,
            50.00,
            '[2026-12-10, 2027-01-06)'::daterange,
            TRUE
        )
) AS seed(listing_id, owner_name, listing_type, zone, latitude, longitude, capacity_units, daily_rate_kes, available_period, caretaker_approved)
WHERE NOT EXISTS (SELECT 1 FROM listings);
"""


def init_db() -> None:
    settings = get_settings()
    with psycopg.connect(settings.database_url, autocommit=False) as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
            cur.execute(SEED_SQL)
        conn.commit()


@contextmanager
def get_db_conn() -> Iterator[psycopg.Connection]:
    settings = get_settings()
    conn = psycopg.connect(settings.database_url, autocommit=False)
    try:
        yield conn
    finally:
        conn.close()