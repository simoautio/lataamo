from __future__ import annotations

from datetime import timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request

from app.core.planner import SLOT_HOURS, compute_effective_slot_price, floor_to_slot

router = APIRouter(prefix="/api/prices", tags=["prices"])


@router.get("")
async def get_prices(request: Request) -> dict:
    controller = request.app.state.controller
    now = controller.clock.now()
    snapshot = controller.last_snapshot
    settings = controller.settings
    tz = ZoneInfo(settings.site.timezone)
    local_today = now.astimezone(tz).date()
    local_tomorrow = local_today + timedelta(days=1)

    window_start = floor_to_slot(now) - timedelta(hours=3)
    window_end = floor_to_slot(now) + timedelta(hours=42)

    planned_set = set()
    if snapshot and snapshot.plan:
        planned_set = {floor_to_slot(dt) for dt in snapshot.plan.selected_slot_starts}

    solar_map = snapshot.telemetry.solar_forecast_w_by_slot if snapshot else {}
    active_phases = (
        snapshot.charger.active_phases
        if snapshot and snapshot.charger.active_phases
        else settings.charger.default_phases
    )
    charge_power_kw = (
        settings.charger.max_current_a * settings.site.nominal_voltage_v * active_phases
    ) / 1000.0

    # Daily predicted solar totals (kWh) for ForecastModal
    today_solar_kwh = 0.0
    tomorrow_solar_kwh = 0.0
    for ts, watts in solar_map.items():
        d = ts.astimezone(tz).date()
        if d == local_today:
            today_solar_kwh += (watts / 1000.0) * SLOT_HOURS
        elif d == local_tomorrow:
            tomorrow_solar_kwh += (watts / 1000.0) * SLOT_HOURS

    slots_out = []
    for s in controller.price_slots:
        st = floor_to_slot(s.slot_start)
        if st < window_start or st >= window_end:
            continue
        predicted_solar_w = solar_map.get(st, 0.0)
        eff_price_c, _ = compute_effective_slot_price(
            grid_price_c_kwh=s.total_price_c_kwh,
            predicted_solar_w=predicted_solar_w,
            charge_power_kw=charge_power_kw,
            settings=settings,
        )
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
                "feedin_price_c_kwh": s.feedin_price_c_kwh,
                "effective_price_c_kwh": eff_price_c,
                "predicted_solar_w": round(predicted_solar_w, 1),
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
        "solar_forecast_enabled": settings.smart.solar_forecast_enabled,
        "today_solar_kwh": round(today_solar_kwh, 1),
        "tomorrow_solar_kwh": round(tomorrow_solar_kwh, 1),
        "slots": slots_out,
    }
