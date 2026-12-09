import base64
from datetime import datetime
from typing import Any
from uuid import uuid4

import httpx

from .config import get_settings

SANDBOX_AUTH_URL = (
    "https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials"
)
SANDBOX_STK_URL = (
    "https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest"
)


def normalize_kenya_msisdn(phone: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if digits.startswith("0") and len(digits) == 10:
        return "254" + digits[1:]
    if digits.startswith("254") and len(digits) == 12:
        return digits
    if len(digits) == 9 and digits.startswith(("7", "1")):
        return "254" + digits
    raise ValueError(f"Invalid Kenyan phone number format: '{phone}'")


def initiate_stk_push(
    phone: str,
    amount_kes: float,
    account_reference: str,
    transaction_desc: str = "Lento Escrow Deposit",
) -> dict[str, Any]:
    settings = get_settings()
    msisdn = normalize_kenya_msisdn(phone)
    amount_int = max(1, int(round(amount_kes)))

    if not settings.mpesa_consumer_key or not settings.mpesa_consumer_secret or not settings.mpesa_passkey:
        simulated_checkout_id = f"ws_CO_SIM_{uuid4().hex[:12]}"
        return {
            "mode": "simulated_sandbox",
            "CheckoutRequestID": simulated_checkout_id,
            "MerchantRequestID": f"MR_{uuid4().hex[:10]}",
            "ResponseCode": "0",
            "CustomerMessage": "Simulated Daraja STK prompt dispatched (configure MPESA_* in .env for live sandbox)",
            "phone": msisdn,
            "amount": amount_int,
        }

    with httpx.Client(timeout=15.0) as client:
        token_resp = client.get(
            SANDBOX_AUTH_URL,
            auth=(settings.mpesa_consumer_key, settings.mpesa_consumer_secret),
        )
        token_resp.raise_for_status()
        access_token = token_resp.json()["access_token"]

        timestamp = datetime.now().strftime("%Y%m%d%H%M%S")
        raw_password = f"{settings.mpesa_shortcode}{settings.mpesa_passkey}{timestamp}"
        password_b64 = base64.b64encode(raw_password.encode("utf-8")).decode("utf-8")

        stk_payload = {
            "BusinessShortCode": settings.mpesa_shortcode,
            "Password": password_b64,
            "Timestamp": timestamp,
            "TransactionType": "CustomerPayBillOnline",
            "Amount": amount_int,
            "PartyA": msisdn,
            "PartyB": settings.mpesa_shortcode,
            "PhoneNumber": msisdn,
            "CallBackURL": settings.mpesa_callback_url,
            "AccountReference": account_reference[:12],
            "TransactionDesc": transaction_desc[:13],
        }

        stk_resp = client.post(
            SANDBOX_STK_URL,
            json=stk_payload,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        stk_resp.raise_for_status()
        data = stk_resp.json()
        data["mode"] = "daraja_sandbox"
        return data


def parse_daraja_callback(body: dict[str, Any]) -> dict[str, Any]:
    stk_callback = body.get("Body", {}).get("stkCallback", {})
    result_code = int(stk_callback.get("ResultCode", 1))
    checkout_request_id = str(stk_callback.get("CheckoutRequestID", ""))
    result_desc = str(stk_callback.get("ResultDesc", ""))

    receipt_number: str | None = None
    amount_paid: float | None = None
    items = stk_callback.get("CallbackMetadata", {}).get("Item", [])
    for item in items:
        name = item.get("Name")
        if name == "MpesaReceiptNumber":
            receipt_number = str(item.get("Value"))
        elif name == "Amount":
            amount_paid = float(item.get("Value"))

    return {
        "success": result_code == 0,
        "result_code": result_code,
        "result_desc": result_desc,
        "checkout_request_id": checkout_request_id,
        "mpesa_receipt": receipt_number,
        "amount_paid": amount_paid,
    }