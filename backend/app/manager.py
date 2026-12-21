from __future__ import annotations

import asyncio
import random
import time
import uuid

from fastapi import WebSocket

from .bots import (
    BotRoundPlan,
    build_bot_plans_for_round,
    is_groq_enabled,
    normalize_difficulty,
    pick_bot_name,
)
from .game import can_call_basta, evaluate_round, pick_next_letter, recalculate_room_scores
from .models import (
    MAX_PLAYERS_PER_ROOM,
    SPIN_DURATION_SECONDS,
    VALID_VOTE_POINTS,
    GameConfig,
    Player,
    Room,
    RoomMode,
    RoundData,
)

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def sanitize_player_name(name: str) -> str:
    cleaned = " ".join((name or "").strip().split())[:20]
    return cleaned if cleaned else f"Jugador {random.randint(10, 99)}"


class RoomManager:
    def __init__(self) -> None:
        self.rooms: dict[str, Room] = {}
        self.connections: dict[str, dict[str, WebSocket]] = {}
        self.player_room: dict[str, str] = {}
        self._timers: dict[str, asyncio.Task] = {}
        self._bot_tasks: dict[str, list[asyncio.Task]] = {}
        self._bot_prep_tasks: dict[str, asyncio.Task] = {}

    def _generate_code(self) -> str:
        for _ in range(50):
            code = "".join(random.choices(CODE_ALPHABET, k=5))
            if code not in self.rooms:
                return code
        return uuid.uuid4().hex[:6].upper()

    def _generate_player_tag(self, room: Room | None = None) -> str:
        used = {p.tag for p in room.players.values()} if room else set()
        for _ in range(50):
            tag = f"{random.randint(1000, 9999)}"
            if tag not in used:
                return tag
        return f"{random.randint(0, 9999):04d}"

    def _cancel_timer(self, code: str) -> None:
        current = asyncio.current_task()
        task = self._timers.pop(code, None)
        if task and task is not current and not task.done():
            task.cancel()

    def _cancel_bot_tasks(self, code: str) -> None:
        current = asyncio.current_task()
        prep = self._bot_prep_tasks.pop(code, None)
        if prep and prep is not current and not prep.done():
            prep.cancel()
        tasks = self._bot_tasks.pop(code, [])
        for t in tasks:
            if t is not current and not t.done():
                t.cancel()

    async def _send(self, ws: WebSocket, payload: dict) -> None:
        try:
            await ws.send_json(payload)
        except Exception:
            pass

    async def broadcast_room(self, code: str, event: str = "room_state", extra: dict | None = None) -> None:
        room = self.rooms.get(code)
        conns = self.connections.get(code, {})
        if not room:
            return
        for pid, ws in list(conns.items()):
            payload = {
                "type": event,
                "room": room.serialize(viewer_id=pid),
                "groqEnabled": is_groq_enabled(),
                "serverTime": time.time(),
            }
            if extra:
                payload.update(extra)
            await self._send(ws, payload)

    async def send_error(self, ws: WebSocket, message: str) -> None:
        await self._send(ws, {"type": "error", "message": message})

    def get_public_rooms_summary(self) -> list[dict]:
        summary = []
        for room in self.rooms.values():
            if room.mode == "public" and room.phase == "waiting":
                humans = room.human_players
                connected = room.connected_players
                connected_count = len(connected)
                if len(humans) > 0 and connected_count < MAX_PLAYERS_PER_ROOM:
                    host = next((p for p in humans if p.is_host), humans[0])
                    summary.append({
                        "code": room.code,
                        "hostName": host.display_name,
                        "players": connected_count,
                        "maxPlayers": MAX_PLAYERS_PER_ROOM,
                        "totalRounds": room.config.total_rounds,
                        "roundSeconds": room.config.round_seconds,
                        "categoriesCount": len(room.config.categories),
                        "categories": list(room.config.categories),
                    })
        summary.sort(key=lambda r: (-r["players"], r["code"]))
        return summary

    async def create_room(
        self,
        ws: WebSocket,
        player_id: str,
        name: str,
        mode: RoomMode = "private",
        raw_config: dict | None = None,
    ) -> None:
        await self.leave_current_room(player_id)

        code = self._generate_code()
        config = self._parse_config(raw_config)
        player = Player(
            id=player_id,
            name=sanitize_player_name(name),
            tag=self._generate_player_tag(),
            is_host=True,
        )
        room = Room(code=code, mode=mode, config=config, players={player_id: player})

        self.rooms[code] = room
        self.connections[code] = {player_id: ws}
        self.player_room[player_id] = code

        await self._send(ws, {
            "type": "joined",
            "playerId": player_id,
            "room": room.serialize(viewer_id=player_id),
            "groqEnabled": is_groq_enabled(),
            "serverTime": time.time(),
        })

    async def join_room(self, ws: WebSocket, player_id: str, name: str, code: str) -> None:
        normalized_code = (code or "").strip().upper()
        room = self.rooms.get(normalized_code)
        if not room:
            await self.send_error(ws, f"No encontramos ninguna sala con el código {normalized_code}.")
            return
        if room.phase != "waiting":
            await self.send_error(ws, "Esa partida ya comenzó. Probá con otra sala o creá una nueva.")
            return
        if len(room.connected_players) >= MAX_PLAYERS_PER_ROOM:
            await self.send_error(ws, "La sala está llena.")
            return

        await self.leave_current_room(player_id)

        player = Player(
            id=player_id,
            name=sanitize_player_name(name),
            tag=self._generate_player_tag(room),
            is_host=False,
        )
        room.players[player_id] = player
        self.connections.setdefault(normalized_code, {})[player_id] = ws
        self.player_room[player_id] = normalized_code

        await self._send(ws, {
            "type": "joined",
            "playerId": player_id,
            "room": room.serialize(viewer_id=player_id),
            "groqEnabled": is_groq_enabled(),
            "serverTime": time.time(),
        })
        await self.broadcast_room(normalized_code)

    async def quick_match(self, ws: WebSocket, player_id: str, name: str) -> None:
        candidates = [
            r for r in self.rooms.values()
            if r.mode == "public"
            and r.phase == "waiting"
            and 0 < len(r.connected_players) < MAX_PLAYERS_PER_ROOM
            and player_id not in r.players
        ]
        candidates.sort(key=lambda r: -len(r.connected_players))

        if candidates:
            await self.join_room(ws, player_id, name, candidates[0].code)
        else:
            await self.create_room(ws, player_id, name, mode="public")

    async def update_config(self, ws: WebSocket, player_id: str, raw_config: dict) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        player = room.players.get(player_id)
        if not player or not player.is_host or room.phase != "waiting":
            await self.send_error(ws, "Solo el anfitrión puede cambiar la configuración antes de empezar.")
            return

        room.config = self._parse_config(raw_config, base=room.config)
        await self.broadcast_room(code)

    async def add_bot(self, ws: WebSocket, player_id: str, raw_difficulty: str | None = None) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        player = room.players.get(player_id)
        if not player or not player.is_host or room.phase != "waiting":
            await self.send_error(ws, "Solo el anfitrión puede agregar bots antes de empezar.")
            return
        if len(room.connected_players) >= MAX_PLAYERS_PER_ROOM:
            await self.send_error(ws, "La sala está llena.")
            return

        diff = normalize_difficulty(raw_difficulty)
        existing_names = {p.name for p in room.players.values()}
        bot_id = f"bot_{uuid.uuid4().hex[:8]}"
        bot = Player(
            id=bot_id,
            name=pick_bot_name(existing_names),
            tag=self._generate_player_tag(room),
            is_host=False,
            is_bot=True,
            bot_difficulty=diff,
        )
        room.players[bot_id] = bot
        await self.broadcast_room(code)

    async def remove_bot(self, ws: WebSocket, player_id: str, bot_id: str) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        player = room.players.get(player_id)
        if not player or not player.is_host or room.phase != "waiting":
            await self.send_error(ws, "Solo el anfitrión puede quitar bots antes de empezar.")
            return
        target = room.players.get(bot_id)
        if not target or not target.is_bot:
            return
        del room.players[bot_id]
        await self.broadcast_room(code)

    async def start_game(self, ws: WebSocket, player_id: str) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        player = room.players.get(player_id)
        if not player or not player.is_host:
            await self.send_error(ws, "Solo el anfitrión puede iniciar la partida.")
            return
        if room.phase not in ("waiting", "finished"):
            return

        self._cancel_timer(code)
        self._cancel_bot_tasks(code)
        room.rounds = []
        room.used_letters = []
        room.review_ends_at = None
        for p in list(room.players.values()):
            if not p.connected:
                del room.players[p.id]
            else:
                p.score = 0
                p.ready_next = False

        await self._start_next_round(code)

    async def _start_next_round(self, code: str) -> None:
        room = self.rooms.get(code)
        if not room:
            return

        self._cancel_timer(code)
        self._cancel_bot_tasks(code)

        if len(room.rounds) >= room.config.total_rounds:
            room.phase = "finished"
            room.review_ends_at = None
            recalculate_room_scores(room)
            await self.broadcast_room(code, event="game_finished")
            return

        letter = pick_next_letter(room.used_letters)
        room.used_letters.append(letter)
        now = time.time()
        rnd = RoundData(
            round_number=len(room.rounds) + 1,
            letter=letter,
            started_at=now,
            ends_at=None,
            spin_ends_at=now + SPIN_DURATION_SECONDS,
            review_category_index=0,
        )
        for pid in room.players:
            rnd.answers[pid] = {cat: "" for cat in room.config.categories}
            room.players[pid].ready_next = False

        room.rounds.append(rnd)
        room.phase = "spinning"
        room.review_ends_at = None
        recalculate_room_scores(room)

        # Preparar respuestas de bots (Groq + diccionario local) en paralelo mientras gira la ruleta
        bots_spec = [
            (b.id, normalize_difficulty(b.bot_difficulty))
            for b in room.bot_players
        ]
        if bots_spec:
            self._bot_prep_tasks[code] = asyncio.create_task(
                build_bot_plans_for_round(letter, list(room.config.categories), bots_spec)
            )

        await self.broadcast_room(code, event="round_spinning")

        round_num = rnd.round_number
        self._timers[code] = asyncio.create_task(
            self._spin_done_task(code, round_num, SPIN_DURATION_SECONDS)
        )

    async def _spin_done_task(self, code: str, round_number: int, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
            await self._begin_playing_round(code, round_number)
        except asyncio.CancelledError:
            pass

    async def _begin_playing_round(self, code: str, round_number: int) -> None:
        room = self.rooms.get(code)
        if not room or room.phase != "spinning":
            return
        rnd = room.current_round
        if not rnd or rnd.round_number != round_number:
            return

        # Obtener planes de bots ya preparados durante la ruleta
        bot_plans: dict[str, BotRoundPlan] = {}
        prep_task = self._bot_prep_tasks.pop(code, None)
        if prep_task:
            try:
                bot_plans = await asyncio.wait_for(prep_task, timeout=2.5)
            except Exception:
                prep_task.cancel()
                bots_spec = [
                    (b.id, normalize_difficulty(b.bot_difficulty))
                    for b in room.bot_players
                ]
                if bots_spec:
                    bot_plans = await build_bot_plans_for_round(
                        rnd.letter,
                        list(room.config.categories),
                        bots_spec,
                        use_groq=False,
                    )

        now = time.time()
        rnd.started_at = now
        rnd.spin_ends_at = None
        if room.config.round_seconds > 0:
            rnd.ends_at = now + room.config.round_seconds
        else:
            rnd.ends_at = None

        room.phase = "playing"
        await self.broadcast_room(code, event="round_started")

        if room.config.round_seconds > 0:
            self._timers[code] = asyncio.create_task(
                self._round_timeout_task(code, round_number, room.config.round_seconds)
            )

        if bot_plans:
            self._bot_tasks[code] = [
                asyncio.create_task(self._run_bot_for_round(code, round_number, plan))
                for plan in bot_plans.values()
            ]

    async def _run_bot_for_round(
        self,
        code: str,
        round_number: int,
        plan: BotRoundPlan,
    ) -> None:
        """Simula el ritmo humano de un bot escribiendo categoría por categoría."""
        try:
            for cat, delay in plan.schedule:
                await asyncio.sleep(delay)
                room = self.rooms.get(code)
                if not room or room.phase != "playing":
                    return
                rnd = room.current_round
                if not rnd or rnd.round_number != round_number or rnd.locked:
                    return
                word = plan.answers.get(cat, "")
                if word:
                    rnd.answers.setdefault(plan.bot_id, {})[cat] = word

            # Si el bot completó todas las columnas válidas, canta ¡Tutti Frutti! tras una breve pausa
            room = self.rooms.get(code)
            if not room or room.phase != "playing":
                return
            rnd = room.current_round
            if not rnd or rnd.round_number != round_number or rnd.locked:
                return
            bot_answers = rnd.answers.get(plan.bot_id, {})
            if can_call_basta(bot_answers, room.config.categories, rnd.letter):
                await asyncio.sleep(plan.basta_delay)
                room = self.rooms.get(code)
                if not room or room.phase != "playing":
                    return
                rnd = room.current_round
                if not rnd or rnd.round_number != round_number or rnd.locked:
                    return
                await self._finalize_round(code, stopped_by=plan.bot_id)
        except asyncio.CancelledError:
            pass

    async def _round_timeout_task(self, code: str, round_number: int, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
            room = self.rooms.get(code)
            if not room or room.phase != "playing":
                return
            rnd = room.current_round
            if not rnd or rnd.round_number != round_number or rnd.locked:
                return
            await self._finalize_round(code, stopped_by=None)
        except asyncio.CancelledError:
            pass

    async def update_answers(self, player_id: str, answers: dict) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        rnd = room.current_round
        if not rnd or room.phase != "playing":
            return
        if not isinstance(answers, dict):
            return

        stored = rnd.answers.setdefault(player_id, {})
        for cat in room.config.categories:
            val = answers.get(cat)
            if isinstance(val, str):
                stored[cat] = val[:60]

    async def call_basta(self, ws: WebSocket, player_id: str, answers: dict) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        rnd = room.current_round
        if not rnd or room.phase != "playing" or rnd.locked:
            return

        await self.update_answers(player_id, answers)
        current_answers = rnd.answers.get(player_id, {})

        if not can_call_basta(current_answers, room.config.categories, rnd.letter):
            await self.send_error(
                ws,
                f"Completá todas las columnas con palabras válidas que empiecen con «{rnd.letter}» antes de cantar ¡Tutti Frutti!",
            )
            return

        await self._finalize_round(code, stopped_by=player_id)

    async def _finalize_round(self, code: str, stopped_by: str | None) -> None:
        room = self.rooms.get(code)
        if not room or room.phase != "playing":
            return
        rnd = room.current_round
        if not rnd or rnd.locked:
            return

        rnd.locked = True
        self._cancel_timer(code)
        self._cancel_bot_tasks(code)

        if stopped_by and stopped_by in room.players:
            rnd.stopped_by = stopped_by
            rnd.stopped_by_name = room.players[stopped_by].display_name

        # Avisar a los clientes que se frenó la ronda para que envíen lo último que tipearon
        await self.broadcast_room(code, event="round_locking")
        await asyncio.sleep(0.5)

        room = self.rooms.get(code)
        if not room or not room.current_round:
            return

        room.phase = "review"
        rnd.review_category_index = 0
        room.review_ends_at = None
        evaluate_round(room, rnd)
        for p in room.players.values():
            p.ready_next = False

        await self.broadcast_room(code, event="round_review")

    async def vote_score(
        self,
        ws: WebSocket,
        player_id: str,
        target_player_id: str,
        category: str,
        points: int,
    ) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        rnd = room.current_round
        if not rnd or room.phase != "review":
            return
        if points not in VALID_VOTE_POINTS:
            await self.send_error(ws, "El puntaje votado debe ser 0, 5 o 10.")
            return
        if rnd.review_category_index >= len(room.config.categories):
            return
        active_cat = room.config.categories[rnd.review_category_index]
        if category != active_cat:
            return
        if target_player_id not in rnd.evaluations or category not in rnd.evaluations[target_player_id]:
            return

        ev = rnd.evaluations[target_player_id][category]
        if not ev.raw:
            return

        # Si vuelve a tocar el mismo puntaje, quitar su voto
        if ev.score_votes.get(player_id) == points:
            ev.score_votes.pop(player_id, None)
        else:
            ev.score_votes[player_id] = points

        evaluate_round(room, rnd)
        await self.broadcast_room(code)

    async def advance_review_category(self, ws: WebSocket, player_id: str) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        rnd = room.current_round
        if not rnd or room.phase != "review":
            return

        player = room.players.get(player_id)
        if not player:
            return

        stopper = room.players.get(rnd.stopped_by) if rnd.stopped_by else None
        stopper_is_human_online = bool(stopper and stopper.connected and not stopper.is_bot)
        can_advance = (
            (player_id == rnd.stopped_by)
            or (not stopper_is_human_online and player.is_host)
        )
        if not can_advance:
            name = rnd.stopped_by_name or "quien cantó ¡Tutti Frutti!"
            await self.send_error(
                ws,
                f"Solo {name} puede pasar a la siguiente categoría.",
            )
            return

        rnd.review_category_index += 1
        if rnd.review_category_index >= len(room.config.categories):
            # Mostrar resumen de puntajes de la ronda antes de pasar a la siguiente letra
            room.phase = "round_summary"
            room.review_ends_at = None
            recalculate_room_scores(room)
            await self.broadcast_room(code, event="round_summary")
        else:
            recalculate_room_scores(room)
            await self.broadcast_room(code)

    async def continue_after_summary(self, ws: WebSocket, player_id: str) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        rnd = room.current_round
        if not rnd or room.phase != "round_summary":
            return

        player = room.players.get(player_id)
        if not player:
            return

        if not (player.is_host or player_id == rnd.stopped_by):
            await self.send_error(
                ws,
                "Solo el anfitrión o quien cantó ¡Tutti Frutti! puede continuar.",
            )
            return

        await self._start_next_round(code)

    async def toggle_veto(self, player_id: str, target_player_id: str, category: str) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        rnd = room.current_round
        if not rnd or room.phase != "review":
            return
        if target_player_id not in rnd.evaluations or category not in rnd.evaluations[target_player_id]:
            return

        ev = rnd.evaluations[target_player_id][category]
        if not ev.raw:
            return

        if player_id in ev.veto_votes:
            ev.veto_votes.remove(player_id)
        else:
            ev.veto_votes.add(player_id)

        evaluate_round(room, rnd)
        await self.broadcast_room(code)

    async def next_round(self, ws: WebSocket, player_id: str) -> None:
        code = self.player_room.get(player_id)
        room = self.rooms.get(code) if code else None
        if room and room.phase == "round_summary":
            await self.continue_after_summary(ws, player_id)
        else:
            await self.advance_review_category(ws, player_id)

    async def back_to_lobby(self, ws: WebSocket, player_id: str) -> None:
        code = self.player_room.get(player_id)
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        player = room.players.get(player_id)
        if not player or not player.is_host:
            await self.send_error(ws, "Solo el anfitrión puede reiniciar la sala.")
            return

        self._cancel_timer(code)
        self._cancel_bot_tasks(code)
        room.phase = "waiting"
        room.rounds = []
        room.used_letters = []
        room.review_ends_at = None
        for p in list(room.players.values()):
            if not p.connected:
                del room.players[p.id]
            else:
                p.score = 0
                p.ready_next = False
        await self.broadcast_room(code)

    async def leave_current_room(self, player_id: str) -> None:
        code = self.player_room.pop(player_id, None)
        if not code:
            return
        room = self.rooms.get(code)
        conns = self.connections.get(code)
        if conns:
            conns.pop(player_id, None)

        if not room:
            return

        player = room.players.get(player_id)
        if player:
            if room.phase == "waiting":
                del room.players[player_id]
            else:
                player.connected = False

            if player.is_host:
                player.is_host = False
                remaining = room.human_players
                if remaining:
                    remaining[0].is_host = True

        if not room.human_players:
            self._cancel_timer(code)
            self._cancel_bot_tasks(code)
            self.rooms.pop(code, None)
            self.connections.pop(code, None)
        else:
            await self.broadcast_room(code)

    def _parse_config(self, raw: dict | None, base: GameConfig | None = None) -> GameConfig:
        cfg = GameConfig(
            categories=list(base.categories) if base else list(GameConfig().categories),
            total_rounds=base.total_rounds if base else GameConfig().total_rounds,
            round_seconds=base.round_seconds if base else GameConfig().round_seconds,
            review_seconds=base.review_seconds if base else GameConfig().review_seconds,
        )
        if isinstance(raw, dict):
            if "categories" in raw and isinstance(raw["categories"], list):
                cfg.categories = raw["categories"]
            if "totalRounds" in raw:
                try:
                    cfg.total_rounds = int(raw["totalRounds"])
                except (ValueError, TypeError):
                    pass
            if "roundSeconds" in raw:
                try:
                    cfg.round_seconds = int(raw["roundSeconds"])
                except (ValueError, TypeError):
                    pass
            if "reviewSeconds" in raw:
                try:
                    cfg.review_seconds = int(raw["reviewSeconds"])
                except (ValueError, TypeError):
                    pass
        return cfg.sanitized()
