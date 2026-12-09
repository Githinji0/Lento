import json
from contextlib import asynccontextmanager
from typing import Any, Literal

import nacl.encoding
import nacl.signing
import psycopg
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .config import get_settings
from .db import get_db_conn, init_db
from .matcher import match_cohort_listings

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title=settings.app_name, version="0.3.0", lifespan=lifespan)


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "lento-api", "env": settings.app_env}


class OutboxItem(BaseModel):
    event_id: str
    event_type: Literal["CHECKIN_HANDSHAKE", "CHECKOUT_HANDSHAKE"]
    created_at: str
    payload: dict[str, Any]


class OutboxSyncRequest(BaseModel):
    events: list[OutboxItem]


class BookingRequest(BaseModel):
    listing_id: str
    tenant_phone: str
    start_date: str
    end_date: str
    total_amount_kes: float


def verify_envelope_signature(payload: dict[str, Any]) -> bool:
    sig_b64 = payload.get("studentSig") or payload.get("hostSig")
    pub_b64 = payload.get("publicKeyBase64")
    signed_msg = payload.get("canonicalPayloadJson")
    if not sig_b64 or not pub_b64 or not signed_msg:
        return bool(payload.get("manifestId") and payload.get("bookingId"))
    try:
        verify_key = nacl.signing.VerifyKey(
            pub_b64.encode("utf-8"), encoder=nacl.encoding.Base64Encoder
        )
        verify_key.verify(
            signed_msg.encode("utf-8"),
            nacl.encoding.Base64Encoder.decode(sig_b64.encode("utf-8")),
        )
        return True
    except Exception:
        return False


@app.get("/api/v1/listings/match")
def search_matches(
    start_date: str,
    end_date: str,
    zone: str | None = None,
) -> dict[str, Any]:
    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT listing_id, owner_name, listing_type, zone,
                           latitude, longitude, daily_rate_kes,
                           lower(available_period)::text,
                           (upper(available_period) - 1)::text
                    FROM listings
                    WHERE caretaker_approved = TRUE
                    """
                )
                rows = cur.fetchall()

        listings = [
            {
                "listing_id": str(r[0]),
                "owner_name": r[1],
                "listing_type": r[2],
                "zone": r[3],
                "latitude": r[4],
                "longitude": r[5],
                "daily_rate_kes": float(r[6]),
                "available_from": r[7],
                "available_to": r[8],
            }
            for r in rows
        ]
        matched = match_cohort_listings(listings, start_date, end_date, zone=zone)
        return {"count": len(matched), "results": matched}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except psycopg.Error as exc:
        raise HTTPException(status_code=500, detail=f"Database error: {exc}") from exc


@app.post("/api/v1/bookings")
def create_booking(req: BookingRequest) -> dict[str, Any]:
    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO sublease_bookings (
                        listing_id, tenant_phone, booking_period,
                        total_amount_kes, escrow_state
                    )
                    VALUES (
                        %s::uuid, %s, daterange(%s::date, %s::date, '[]'),
                        %s, 'INITIATED'
                    )
                    RETURNING booking_id::text, escrow_state
                    """,
                    (
                        req.listing_id,
                        req.tenant_phone,
                        req.start_date,
                        req.end_date,
                        req.total_amount_kes,
                    ),
                )
                row = cur.fetchone()
            conn.commit()
        return {"booking_id": row[0], "escrow_state": row[1]}
    except psycopg.errors.ExclusionViolation as exc:
        raise HTTPException(
            status_code=409,
            detail="Booking dates overlap with an existing active or escrowed booking",
        ) from exc
    except psycopg.Error as exc:
        raise HTTPException(status_code=500, detail=f"Database error: {exc}") from exc


@app.post("/api/v1/sync/outbox")
def sync_outbox(batch: OutboxSyncRequest) -> dict[str, Any]:
    accepted: list[str] = []
    rejected: list[str] = []

    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                for ev in batch.events:
                    if not verify_envelope_signature(ev.payload):
                        rejected.append(ev.event_id)
                        continue

                    cur.execute(
                        """
                        INSERT INTO synced_outbox_events (
                            event_id, event_type, payload_json, client_created_at
                        )
                        VALUES (%s::uuid, %s, %s::jsonb, %s::timestamptz)
                        ON CONFLICT (event_id) DO NOTHING
                        """,
                        (
                            ev.event_id,
                            ev.event_type,
                            json.dumps(ev.payload),
                            ev.created_at,
                        ),
                    )
                    accepted.append(ev.event_id)
            conn.commit()
    except psycopg.Error as exc:
        raise HTTPException(status_code=500, detail=f"Sync DB error: {exc}") from exc

    return {"accepted_event_ids": accepted, "rejected_event_ids": rejected}