import logging
import uuid
from typing import Optional
from fastapi import HTTPException, Request

logger = logging.getLogger("lento.uuid_debug")
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


def parse_uuid_or_none(raw_value: object, field_name: str) -> Optional[uuid.UUID]:
    """Convert blank/None inputs to None; raise HTTP 400 with debug log on malformed UUIDs."""
    if raw_value is None:
        return None
    text = str(raw_value).strip()
    if text == "" or text.lower() in {"null", "none", "undefined"}:
        logger.warning("Blank UUID normalized to None for field=%s raw=%r", field_name, raw_value)
        return None
    try:
        return uuid.UUID(text)
    except ValueError as exc:
        logger.error("Invalid UUID rejected field=%s raw=%r err=%s", field_name, raw_value, exc)
        raise HTTPException(
            status_code=400,
            detail=f"Invalid UUID for '{field_name}': {text!r}",
        ) from exc


def require_uuid(raw_value: object, field_name: str) -> uuid.UUID:
    """Require a valid RFC-4122 UUID; log and raise HTTP 400 if blank or malformed."""
    parsed = parse_uuid_or_none(raw_value, field_name)
    if parsed is None:
        logger.error("Missing required UUID field=%s raw=%r", field_name, raw_value)
        raise HTTPException(
            status_code=400,
            detail=f"Required UUID field '{field_name}' cannot be empty.",
        )
    return parsed


async def log_booking_debug_middleware(request: Request, call_next):
    """Attach to FastAPI app via app.middleware('http')(log_booking_debug_middleware)."""
    if "/bookings" in request.url.path or "/sync" in request.url.path:
        body_bytes = await request.body()
        logger.info(
            "INCOMING %s %s body=%s",
            request.method,
            request.url.path,
            body_bytes.decode("utf-8", errors="replace"),
        )
    response = await call_next(request)
    if "/bookings" in request.url.path or "/sync" in request.url.path:
        logger.info(
            "OUTGOING %s %s status=%s",
            request.method,
            request.url.path,
            response.status_code,
        )
    return response