from __future__ import annotations

from fastapi import APIRouter, Request

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


@router.get("")
async def list_sessions(request: Request, limit: int = 50, offset: int = 0) -> dict:
    repo = request.app.state.controller.repo
    sessions = await repo.list_sessions(limit=min(limit, 200), offset=max(0, offset))
    stats = await repo.get_lifetime_stats()
    return {
        "stats": stats,
        "sessions": [s.model_dump(mode="json") for s in sessions],
    }


@router.get("/{session_id}/samples")
async def get_session_samples(session_id: int, request: Request) -> list[dict]:
    repo = request.app.state.controller.repo
    return await repo.get_session_samples(session_id)
