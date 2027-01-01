"""RFID tags that may approve charging. Only administrators reach these routes."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, StringConstraints

router = APIRouter(prefix="/api/tags", tags=["tags"])


class TagNameRequest(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


@router.get("")
async def list_tags(request: Request) -> dict:
    controller = request.app.state.controller
    learning, known = controller.tags.learning, await controller.tags.known()
    return {
        # Show only the end of an ID: the whole number is enough to copy a tag.
        "tags": [
            {**tag.model_dump(mode="json", exclude={"tag_id", "reader_id"}), "hint": tag.tag_id[-4:]}
            for tag in await controller.repo.list_tags()
        ],
        "learning": {
            "until": learning.until.isoformat(),
            "hint": learning.tag_id[-4:] or None,
            "known": known.name if known else None,
        } if learning else None,
        "reader": controller.ha_client.tag_events,
    }


@router.post("/learn")
async def learn_tag(request: Request) -> dict:
    controller = request.app.state.controller
    if controller.ha_client.tag_events != "ready":
        raise HTTPException(409, "Home Assistant does not send tag events to Lataamo")
    controller.tags.learn()
    return await list_tags(request)


@router.delete("/learn")
async def stop_learning(request: Request) -> dict:
    request.app.state.controller.tags.stop_learning()
    return await list_tags(request)


@router.post("")
async def save_tag(body: TagNameRequest, request: Request) -> dict:
    await request.app.state.controller.tags.save(body.name)
    return await list_tags(request)


@router.delete("/{tag_id}")
async def remove_tag(tag_id: int, request: Request) -> dict:
    if not await request.app.state.controller.tags.remove(tag_id):
        raise HTTPException(404, "Tag not found")
    return await list_tags(request)
