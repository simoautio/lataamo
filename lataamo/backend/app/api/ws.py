from __future__ import annotations

import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.api.access import authorized, visible_snapshot
from app.core.models import LiveSnapshot

router = APIRouter()


@router.websocket("/api/ws")
async def websocket_live(ws: WebSocket) -> None:
    if not authorized(ws):
        await ws.close(code=1008)
        return
    await ws.accept()
    controller = ws.app.state.controller
    queue: asyncio.Queue[str] = asyncio.Queue(maxsize=4)

    async def on_snapshot(snapshot: LiveSnapshot) -> None:
        payload = visible_snapshot(ws, snapshot).model_dump_json()
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        await queue.put(payload)

    controller.subscribe_ws(on_snapshot)
    try:
        if controller.last_snapshot is not None:
            await ws.send_text(visible_snapshot(ws, controller.last_snapshot).model_dump_json())

        async def sender() -> None:
            while True:
                msg = await queue.get()
                await ws.send_text(msg)

        async def receiver() -> None:
            while True:
                await ws.receive_text()

        send_task = asyncio.create_task(sender())
        recv_task = asyncio.create_task(receiver())
        await asyncio.wait({send_task, recv_task}, return_when=asyncio.FIRST_COMPLETED)
        send_task.cancel()
        recv_task.cancel()
        # Retrieve the disconnect exception so asyncio doesn't log it as an error.
        await asyncio.gather(send_task, recv_task, return_exceptions=True)
    except WebSocketDisconnect:
        pass
    finally:
        controller.unsubscribe_ws(on_snapshot)
