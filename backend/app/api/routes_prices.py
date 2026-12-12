from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Request

from app.core.planner import floor_to_slot

router = APIRouter(prefix="/api/prices", tags=["prices"])


@router.get("")
async def get_prices(request: Request) -> dict:
    controller = request.app.state.controller
    now = controller.clock.now()
    snapshot = controller.last_snapshot
    settings = controller.settings

    window_start = floor_to_slot(now) - timedelta(hours=3)
    window_end = floor_to_slot(now) + timedelta(hours=42)

    planned_set = set()
    if snapshot and snapshot.plan:
        planned_set = {floor_to_slot(dt) for dt in snapshot.plan.selected_slot_starts}

    slots_out = []
    for s in controller.price_slots:
        st = floor_to_slot(s.slot_start)
        if st < window_start or st >= window_end:
            continue
        below_threshold = (
            settings.smart.price_threshold_enabled
            and s.total_price_c_kwh <= settings.smart.price_threshold_c
        )
        slots_out.append(
            {
                "slot_start": s.slot_start.isoformat(),
                "slot_end": s.slot_end.isoformat(),
                "spot_price_c_kwh": s.spot_price_c_kwh,
                "fees_c_kwh": s.fees_c_kwh,
                "total_price_c_kwh": s.total_price_c_kwh,
                "is_planned": st in planned_set,
                "below_threshold": below_threshold,
                "is_current": st == floor_to_slot(now),
            }
        )

    return {
        "currency": settings.tariff.currency,
        "timezone": settings.site.timezone,
        "price_threshold_enabled": settings.smart.price_threshold_enabled,
        "price_threshold_c": settings.smart.price_threshold_c,
        "slots": slots_out,
    }
