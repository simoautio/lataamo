"""Lataamo controller integration."""

import base64
import logging
from datetime import timedelta

from aiohttp import ClientError, ClientTimeout
from homeassistant.const import Platform
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

DOMAIN = "lataamo"
PLATFORMS = [
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.SELECT,
    Platform.NUMBER,
    Platform.SWITCH,
    Platform.TEXT,
]


async def request(hass, data, method="GET", path="home-assistant", body=None):
    if "token" in data:
        auth = "Bearer " + data["token"]
    else:
        auth = "Basic " + base64.b64encode(("lataamo:" + data["password"]).encode()).decode()
    try:
        async with async_get_clientsession(hass).request(
            method,
            f"{data['url']}/api/{path}",
            json=body,
            headers={"Authorization": auth},
            timeout=ClientTimeout(total=10),
            allow_redirects=False,
        ) as response:
            if response.status == 401:
                raise PermissionError
            if response.status != 200:
                raise HomeAssistantError(f"Lataamo returned HTTP {response.status}")
            if method == "GET":
                result = await response.json()
                if (
                    not isinstance(result, dict)
                    or not isinstance(result.get("entities"), dict)
                    or not isinstance(result.get("state"), dict)
                    or "mode" not in result["entities"]
                ):
                    raise HomeAssistantError("Invalid Lataamo response")
                return result
    except (ClientError, TimeoutError, ValueError) as err:
        raise HomeAssistantError("Could not reach Lataamo") from err


class Coordinator(DataUpdateCoordinator):
    async def _async_update_data(self):
        try:
            return await request(self.hass, self.config_entry.data)
        except (HomeAssistantError, PermissionError) as err:
            raise UpdateFailed("Cannot read Lataamo status") from err

    async def write(self, path, body):
        method = "PATCH" if path == "vehicle/limits" else "POST"
        try:
            await request(self.hass, self.config_entry.data, method, path, body)
        except PermissionError as err:
            raise HomeAssistantError("Lataamo rejected the credentials") from err
        await self.async_refresh()


async def async_setup_entry(hass, entry):
    coordinator = Coordinator(
        hass,
        logging.getLogger(__name__),
        name=DOMAIN,
        config_entry=entry,
        update_interval=timedelta(seconds=5),
        always_update=False,
    )
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass, entry):
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
