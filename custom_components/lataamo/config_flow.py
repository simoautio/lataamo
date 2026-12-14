"""Discover the Supervisor app or connect to a standalone controller."""

import voluptuous as vol
from homeassistant.config_entries import ConfigFlow
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import selector
from yarl import URL

from . import DOMAIN, request


class LataamoFlow(ConfigFlow, domain=DOMAIN):
    async def async_step_hassio(self, discovery_info):
        host = discovery_info.slug.replace("_", "-")
        self._data = {"url": f"http://{host}:7070", "token": discovery_info.config["token"]}
        await self.async_set_unique_id(discovery_info.uuid)
        self._abort_if_unique_id_configured(updates=self._data)
        return await self.async_step_hassio_confirm()

    async def async_step_hassio_confirm(self, user_input=None):
        if user_input is not None:
            return await self._connect(self._data, "hassio_confirm", vol.Schema({}))
        return self.async_show_form(step_id="hassio_confirm", data_schema=vol.Schema({}))

    async def async_step_user(self, user_input=None):
        schema = vol.Schema(
            {
                vol.Required("url"): str,
                vol.Required("password"): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                ),
            }
        )
        if user_input is None:
            return self.async_show_form(step_id="user", data_schema=schema)
        try:
            url = URL(user_input["url"])
            if (
                url.scheme not in ("http", "https")
                or not url.host
                or url.user is not None
                or url.query_string
                or url.fragment
            ):
                raise ValueError
        except ValueError:
            return self.async_show_form(
                step_id="user", data_schema=schema, errors={"url": "invalid_url"}
            )
        data = {**user_input, "url": str(url).rstrip("/")}
        await self.async_set_unique_id(data["url"])
        self._abort_if_unique_id_configured()
        return await self._connect(data, "user", schema)

    async def _connect(self, data, step_id, schema):
        try:
            await request(self.hass, data)
        except PermissionError:
            error = "invalid_auth"
        except HomeAssistantError:
            error = "cannot_connect"
        else:
            return self.async_create_entry(title="Lataamo", data=data)
        return self.async_show_form(step_id=step_id, data_schema=schema, errors={"base": error})
