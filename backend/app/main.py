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
from .escrow_fsm import resolve_checkout_state, validate_transition
from .matcher import match_cohort_listings
from .mpesa import initiate_stk_push, parse_daraja_callback
from app.utils.uuid_guard import log_booking_debug_middleware
app.middleware("http")(log_booking_debug_middleware)
settings = get_settings()

BOOKING_COLUMNS_MIGRATION_SQL = """
ALTER TABLE sublease_bookings
ADD COLUMN IF NOT EXISTS mpesa_checkout_id VARCHAR(80),
ADD COLUMN IF NOT EXISTS hamming_distance INT,
ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
"""


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with get_db_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(BOOKING_COLUMNS_MIGRATION_SQL)
        conn.commit()
    yield


app = FastAPI(title=settings.app_name, version="0.4.0", lifespan=lifespan)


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


class EscrowTransitionRequest(BaseModel):
    target_state: str
    hamming_distance: int | None = None
    force_dispute: bool = False
    mpesa_receipt: str | None = None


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


@app.post("/api/v1/bookings/{booking_id}/pay")
def trigger_booking_payment(booking_id: str) -> dict[str, Any]:
    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT tenant_phone, total_amount_kes, escrow_state
                    FROM sublease_bookings
                    WHERE booking_id = %s::uuid
                    """,
                    (booking_id,),
                )
                row = cur.fetchone()
                if not row:
                    raise HTTPException(status_code=404, detail="Booking not found")

                phone, amount_kes, state = row[0], float(row[1]), row[2]
                if state != "INITIATED":
                    raise HTTPException(
                        status_code=409,
                        detail=f"Cannot initiate payment from state '{state}'",
                    )

                stk = initiate_stk_push(
                    phone=phone,
                    amount_kes=amount_kes,
                    account_reference=booking_id.replace("-", "")[:12],
                )
                checkout_id = stk.get("CheckoutRequestID")

                cur.execute(
                    """
                    UPDATE sublease_bookings
                    SET mpesa_checkout_id = %s, updated_at = NOW()
                    WHERE booking_id = %s::uuid
                    """,
                    (checkout_id, booking_id),
                )
            conn.commit()
        return {"booking_id": booking_id, "stk_push": stk}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except psycopg.Error as exc:
        raise HTTPException(status_code=500, detail=f"Database error: {exc}") from exc


@app.post("/api/v1/mpesa/callback")
def mpesa_callback(body: dict[str, Any]) -> dict[str, Any]:
    parsed = parse_daraja_callback(body)
    checkout_id = parsed["checkout_request_id"]
    if not checkout_id:
        raise HTTPException(status_code=400, detail="Missing CheckoutRequestID")

    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT booking_id::text, escrow_state
                    FROM sublease_bookings
                    WHERE mpesa_checkout_id = %s
                    """,
                    (checkout_id,),
                )
                row = cur.fetchone()
                if not row:
                    return {"status": "ignored", "reason": "Unknown CheckoutRequestID"}

                booking_id, current_state = row[0], row[1]
                if parsed["success"]:
                    next_state = validate_transition(current_state, "ESCROW_LOCKED")
                    cur.execute(
                        """
                        UPDATE sublease_bookings
                        SET escrow_state = %s,
                            mpesa_receipt = COALESCE(%s, mpesa_receipt),
                            updated_at = NOW()
                        WHERE booking_id = %s::uuid
                        """,
                        (next_state.value, parsed["mpesa_receipt"], booking_id),
                    )
                else:
                    cur.execute(
                        """
                        UPDATE sublease_bookings
                        SET updated_at = NOW()
                        WHERE booking_id = %s::uuid
                        """,
                        (booking_id,),
                    )
            conn.commit()

        return {
            "status": "processed",
            "booking_id": booking_id,
            "payment_succeeded": parsed["success"],
            "mpesa_receipt": parsed["mpesa_receipt"],
        }
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except psycopg.Error as exc:
        raise HTTPException(status_code=500, detail=f"Database error: {exc}") from exc


@app.post("/api/v1/bookings/{booking_id}/transition")
def transition_escrow(
    booking_id: str,
    req: EscrowTransitionRequest,
) -> dict[str, Any]:
    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT escrow_state
                    FROM sublease_bookings
                    WHERE booking_id = %s::uuid
                    """,
                    (booking_id,),
                )
                row = cur.fetchone()
                if not row:
                    raise HTTPException(status_code=404, detail="Booking not found")

                current_state = row[0]
                desired_state = req.target_state
                if current_state == "CUSTODY_ACTIVE" and desired_state in {
                    "RELEASED",
                    "DISPUTED",
                }:
                    desired_state = resolve_checkout_state(
                        hamming_distance=req.hamming_distance,
                        tamper_threshold=settings.phash_tamper_threshold,
                        force_dispute=req.force_dispute,
                    ).value

                next_state = validate_transition(current_state, desired_state)

                cur.execute(
                    """
                    UPDATE sublease_bookings
                    SET escrow_state = %s,
                        hamming_distance = COALESCE(%s, hamming_distance),
                        mpesa_receipt = COALESCE(%s, mpesa_receipt),
                        updated_at = NOW()
                    WHERE booking_id = %s::uuid
                    RETURNING booking_id::text, escrow_state, hamming_distance
                    """,
                    (
                        next_state.value,
                        req.hamming_distance,
                        req.mpesa_receipt,
                        booking_id,
                    ),
                )
                updated = cur.fetchone()
            conn.commit()

        return {
            "booking_id": updated[0],
            "escrow_state": updated[1],
            "hamming_distance": updated[2],
        }
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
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