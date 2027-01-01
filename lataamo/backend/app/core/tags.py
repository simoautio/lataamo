"""RFID tags approve one cable connection, like the Allow charging button.

A tag is valid only from the reader it was saved with. Home Assistant also accepts tag IDs from phones.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta

from fastapi import HTTPException

from app.core.charging_access import ChargingAccess
from app.core.models import RfidTag
from app.db.repository import Repository

logger = logging.getLogger(__name__)

EARLY = timedelta(minutes=2)  # A tag can be shown before the cable is plugged in
READING = timedelta(minutes=1)
NAMING = timedelta(minutes=10)


@dataclass
class Learning:
    until: datetime
    tag_id: str = ""
    reader_id: str = ""


@dataclass
class Waiting:
    tag: RfidTag
    until: datetime


class TagAccess:
    def __init__(self, repo: Repository, now: Callable[[], datetime], rejected: Callable[[], Awaitable[None]]) -> None:
        self._repo = repo
        self._now = now
        self._rejected = rejected
        self._scans: list[tuple[datetime, str, str]] = []
        self._learning: Learning | None = None
        self._waiting: Waiting | None = None

    def scan(self, tag_id: str, reader_id: str) -> None:
        now = self._now()
        learning = self.learning
        if learning and not learning.tag_id:
            self._learning = Learning(now + NAMING, tag_id, reader_id)
        else:
            self._scans.append((now, tag_id, reader_id))

    async def process(self, access: ChargingAccess | None) -> str | None:
        """Handle new scans. Returns the name of the tag that approved the current connection."""
        scans, self._scans = self._scans, []
        for at, tag_id, reader_id in scans:
            tags = await self._repo.list_tags()
            tag = next((t for t in tags if (t.tag_id, t.reader_id) == (tag_id, reader_id)), None)
            if tag:
                logger.info("Saved RFID tag read")
                self._waiting = Waiting(tag, at + EARLY)
                await self._repo.tag_used(tag.id, at)
            elif any(tag_id == t.tag_id or reader_id == t.reader_id for t in tags):
                await self._rejected()
        waiting = self._waiting
        if not waiting:
            return None
        if not access or self._now() >= waiting.until:
            self._waiting = None
        elif access.allow(access.connection_id):
            self._waiting = None
            return waiting.tag.name
        return None

    def cancel(self) -> None:
        """Forget a tag that has not met a cable yet."""
        self._scans.clear()
        self._waiting = None

    @property
    def learning(self) -> Learning | None:
        if self._learning and self._now() >= self._learning.until:
            self._learning = None
        return self._learning

    def learn(self) -> None:
        self._learning = Learning(self._now() + READING)

    def stop_learning(self) -> None:
        self._learning = None

    async def known(self) -> RfidTag | None:
        """The saved tag that was shown while adding a new one."""
        new = self.learning
        return next((
            t for t in await self._repo.list_tags() if new and (t.tag_id, t.reader_id) == (new.tag_id, new.reader_id)
        ), None)

    async def save(self, name: str) -> None:
        new = self.learning
        if not new or not new.tag_id:
            raise HTTPException(409, "Show the tag to the reader first")
        if await self.known():
            raise HTTPException(409, "This tag is already saved")
        self._learning = None
        await self._repo.add_tag(name, new.tag_id, new.reader_id, self._now())

    async def remove(self, tag: int) -> bool:
        if self._waiting and self._waiting.tag.id == tag:
            self._waiting = None
        return await self._repo.delete_tag(tag)
