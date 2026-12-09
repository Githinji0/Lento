from enum import Enum


class EscrowState(str, Enum):
    INITIATED = "INITIATED"
    ESCROW_LOCKED = "ESCROW_LOCKED"
    CUSTODY_ACTIVE = "CUSTODY_ACTIVE"
    RELEASED = "RELEASED"
    DISPUTED = "DISPUTED"
    REFUNDED = "REFUNDED"
    CANCELLED = "CANCELLED"


ALLOWED_TRANSITIONS: dict[EscrowState, set[EscrowState]] = {
    EscrowState.INITIATED: {EscrowState.ESCROW_LOCKED, EscrowState.CANCELLED},
    EscrowState.ESCROW_LOCKED: {EscrowState.CUSTODY_ACTIVE, EscrowState.REFUNDED},
    EscrowState.CUSTODY_ACTIVE: {EscrowState.RELEASED, EscrowState.DISPUTED},
    EscrowState.DISPUTED: {EscrowState.RELEASED, EscrowState.REFUNDED},
    EscrowState.RELEASED: set(),
    EscrowState.REFUNDED: set(),
    EscrowState.CANCELLED: set(),
}


class InvalidEscrowTransition(ValueError):
    pass


def validate_transition(current_state: str, next_state: str) -> EscrowState:
    try:
        curr = EscrowState(current_state)
        nxt = EscrowState(next_state)
    except ValueError as exc:
        raise InvalidEscrowTransition(
            f"Unknown escrow state in transition '{current_state}' -> '{next_state}'"
        ) from exc

    if nxt not in ALLOWED_TRANSITIONS[curr]:
        raise InvalidEscrowTransition(
            f"Illegal escrow transition: {curr.value} -> {nxt.value}"
        )
    return nxt


def resolve_checkout_state(
    hamming_distance: int | None,
    tamper_threshold: int,
    force_dispute: bool = False,
) -> EscrowState:
    if force_dispute:
        return EscrowState.DISPUTED
    if hamming_distance is not None and hamming_distance > tamper_threshold:
        return EscrowState.DISPUTED
    return EscrowState.RELEASED