from __future__ import annotations

from datetime import timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request

from app.core.models import PriceSlot
from app.core.planner import (
    SLOT_HOURS,
    compute_effective_slot_price,
    estimate_price,
    floor_to_slot,
)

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

    window_start = floor_to_slot(now)
    plan = snapshot.plan if snapshot else None
    soc = snapshot.telemetry.vehicle_soc_pct if snapshot else None
    solar, house, battery = (
        controller.profiles.predict(now, settings, snapshot.telemetry, plan=plan)
        if snapshot
        else ({}, {}, {})
    )
    solar_map = snapshot.telemetry.solar_forecast_w_by_slot if snapshot else {}
    active_phases = (
        snapshot.charger.active_phases
        if snapshot and snapshot.charger.active_phases
        else settings.charger.default_phases
    )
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
    prices = {p.slot_start: p for p in controller.price_slots if p.slot_end > now}
    estimate = estimate_price(list(prices.values()), settings.tariff.fallback_night_price_c)
    for i in range(192):
        st = window_start + timedelta(minutes=15 * i)
        s = prices.get(st)
        known = s is not None
        if not s:
            s = PriceSlot(
                slot_start=st,
                slot_end=st + timedelta(minutes=15),
                source="estimate",
                spot_price_c_kwh=estimate,
                fees_c_kwh=0,
                total_price_c_kwh=estimate,
                feedin_price_c_kwh=settings.tariff.feedin_fixed_c
                if settings.tariff.feedin_mode == "fixed"
                else 0,
            )
        predicted_solar_w = solar.get(st, 0)
        house_w = house.get(st)
        amps = plan.amps_by_slot.get(st, 0) if plan else 0
        planned_w = amps * active_phases * settings.site.nominal_voltage_v
        solar_surplus_w = max(0.0, float(predicted_solar_w) - float(house_w or 0.0))
        planned_solar_w = min(float(planned_w), solar_surplus_w)
        if plan and plan.learned_power_used and amps:
            # The charger may offer more power than the battery is expected to accept.
            end = min(st + timedelta(minutes=15), plan.estimated_finish_at)
            seconds = (end - max(st, plan.generated_at)).total_seconds()
            if seconds > 0:
                planned_w = plan.energy_by_slot[st] * 3_600_000 / seconds
                planned_solar_w = plan.solar_energy_by_slot.get(st, 0) * 3_600_000 / seconds
        vehicle_capacity = settings.get_active_vehicle().capacity_kwh
        if plan and soc is not None and vehicle_capacity > 0:
            soc = min(
                100.0,
                soc
                + plan.energy_by_slot.get(st, 0)
                * controller.effective_efficiency
                * 100
                / vehicle_capacity,
            )
        eff_price_c = plan.effective_price_by_slot.get(st) if plan else None
        if eff_price_c is None:
            eff_price_c, _ = compute_effective_slot_price(
                s.total_price_c_kwh,
                solar_map.get(st, 0),
                active_phases * settings.charger.max_current_a * settings.site.nominal_voltage_v / 1000,
                settings,
                s.feedin_price_c_kwh,
                house_baseload_w=house_w,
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
                "is_planned": bool(amps),
                "known": known,
                "house_w": round(house_w, 1) if house_w is not None else None,
                "battery_soc": battery.get(st),
                "vehicle_soc": round(soc, 1) if soc is not None else None,
                "planned_w": round(planned_w, 1),
                "planned_solar_w": round(planned_solar_w, 1),
                "is_current": st == floor_to_slot(now),
            }
        )

    return {
        "currency": settings.tariff.currency,
        "timezone": settings.site.timezone,
        "price_source": settings.tariff.price_source,
        "solar_forecast_enabled": settings.smart.solar_forecast_enabled,
        "solar_accuracy": controller.profiles.solar_accuracy,
        "today_solar_kwh": round(today_solar_kwh, 1),
        "tomorrow_solar_kwh": round(tomorrow_solar_kwh, 1),
        "slots": slots_out,
    }
