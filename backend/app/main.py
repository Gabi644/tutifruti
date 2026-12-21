from __future__ import annotations

import logging
import os
import uuid

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .bots import is_groq_enabled
from .manager import RoomManager

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


def _parse_allowed_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "*").strip()
    if not raw or raw == "*":
        return ["*"]
    return [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]


ALLOWED_ORIGINS = _parse_allowed_origins()
ALLOW_ALL_ORIGINS = ALLOWED_ORIGINS == ["*"]

app = FastAPI(title="Tutti Frutti Online API", version="0.1.0")

# En local/HTML estático permite "*"; en producción configurar CORS_ORIGINS (ej. https://tu-app.vercel.app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

manager = RoomManager()


@app.get("/api/health")
async def health() -> dict:
    total_players = sum(len(r.human_players) for r in manager.rooms.values())
    return {
        "status": "ok",
        "rooms": len(manager.rooms),
        "players": total_players,
        "groqEnabled": is_groq_enabled(),
    }


@app.get("/api/public-rooms")
async def public_rooms() -> dict:
    return {"rooms": manager.get_public_rooms_summary()}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    if not ALLOW_ALL_ORIGINS:
        origin = (ws.headers.get("origin") or "").rstrip("/")
        if origin and origin not in ALLOWED_ORIGINS:
            await ws.close(code=1008)
            return

    await ws.accept()
    player_id = uuid.uuid4().hex[:12]

    try:
        while True:
            data = await ws.receive_json()
            if not isinstance(data, dict):
                continue

            msg_type = data.get("type")

            if msg_type == "create_room":
                mode = "public" if data.get("mode") == "public" else "private"
                await manager.create_room(
                    ws=ws,
                    player_id=player_id,
                    name=str(data.get("name", "")),
                    mode=mode,
                    raw_config=data.get("config"),
                )
            elif msg_type == "join_room":
                await manager.join_room(
                    ws=ws,
                    player_id=player_id,
                    name=str(data.get("name", "")),
                    code=str(data.get("code", "")),
                )
            elif msg_type == "quick_match":
                await manager.quick_match(
                    ws=ws,
                    player_id=player_id,
                    name=str(data.get("name", "")),
                )
            elif msg_type == "list_public_rooms":
                await ws.send_json({
                    "type": "public_rooms",
                    "rooms": manager.get_public_rooms_summary(),
                })
            elif msg_type == "update_config":
                await manager.update_config(ws, player_id, data.get("config") or {})
            elif msg_type == "add_bot":
                await manager.add_bot(ws, player_id, data.get("difficulty"))
            elif msg_type == "remove_bot":
                await manager.remove_bot(ws, player_id, str(data.get("botId", "")))
            elif msg_type == "start_game":
                await manager.start_game(ws, player_id)
            elif msg_type == "update_answers":
                await manager.update_answers(player_id, data.get("answers") or {})
            elif msg_type == "call_basta":
                await manager.call_basta(ws, player_id, data.get("answers") or {})
            elif msg_type == "vote_score":
                try:
                    pts = int(data.get("points", -1))
                except (ValueError, TypeError):
                    pts = -1
                await manager.vote_score(
                    ws=ws,
                    player_id=player_id,
                    target_player_id=str(data.get("targetPlayerId", "")),
                    category=str(data.get("category", "")),
                    points=pts,
                )
            elif msg_type == "advance_review":
                await manager.advance_review_category(ws, player_id)
            elif msg_type == "continue_round":
                await manager.continue_after_summary(ws, player_id)
            elif msg_type == "toggle_veto":
                await manager.toggle_veto(
                    player_id=player_id,
                    target_player_id=str(data.get("targetPlayerId", "")),
                    category=str(data.get("category", "")),
                )
            elif msg_type == "next_round":
                await manager.next_round(ws, player_id)
            elif msg_type == "back_to_lobby":
                await manager.back_to_lobby(ws, player_id)
            elif msg_type == "leave_room":
                await manager.leave_current_room(player_id)
            elif msg_type == "ping":
                await ws.send_json({"type": "pong"})
            else:
                await manager.send_error(ws, f"Acción desconocida: {msg_type}")

    except WebSocketDisconnect:
        await manager.leave_current_room(player_id)
    except Exception:
        logger.exception("Error inesperado en WebSocket para player_id=%s", player_id)
        await manager.leave_current_room(player_id)
