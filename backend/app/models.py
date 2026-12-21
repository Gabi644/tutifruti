from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

RoomMode = Literal["private", "public"]
RoomPhase = Literal["waiting", "spinning", "playing", "review", "round_summary", "finished"]
WordStatus = Literal["unique", "duplicate", "invalid", "empty"]

DEFAULT_CATEGORIES: list[str] = [
    "Nombre",
    "Animal",
    "País / Ciudad",
    "Fruta / Comida",
    "Cosa",
    "Color",
]

PLAYABLE_LETTERS: list[str] = [
    "A", "B", "C", "D", "E", "F", "G", "H", "I", "J",
    "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V",
]

MAX_PLAYERS_PER_ROOM = 8
MAX_CATEGORIES = 8
SPIN_DURATION_SECONDS = 3.2
VALID_VOTE_POINTS = (0, 5, 10)


@dataclass
class GameConfig:
    categories: list[str] = field(default_factory=lambda: list(DEFAULT_CATEGORIES))
    total_rounds: int = 5
    round_seconds: int = 0  # 0 = Sin tiempo (se frena solo con ¡Tutti Frutti!)
    review_seconds: int = 25

    def sanitized(self) -> GameConfig:
        clean_cats = [c.strip()[:24] for c in self.categories if isinstance(c, str) and c.strip()]
        if len(clean_cats) < 2:
            clean_cats = list(DEFAULT_CATEGORIES)
        clean_cats = clean_cats[:MAX_CATEGORIES]

        total_rounds = max(1, min(15, int(self.total_rounds)))
        raw_seconds = int(self.round_seconds)
        if raw_seconds <= 0:
            round_seconds = 0
        else:
            round_seconds = max(20, min(180, raw_seconds))
        review_seconds = max(10, min(60, int(self.review_seconds)))

        return GameConfig(
            categories=clean_cats,
            total_rounds=total_rounds,
            round_seconds=round_seconds,
            review_seconds=review_seconds,
        )

    def to_dict(self) -> dict:
        return {
            "categories": list(self.categories),
            "totalRounds": self.total_rounds,
            "roundSeconds": self.round_seconds,
            "reviewSeconds": self.review_seconds,
        }


@dataclass
class Player:
    id: str
    name: str
    tag: str = ""
    is_host: bool = False
    is_bot: bool = False
    bot_difficulty: str | None = None
    score: int = 0
    connected: bool = True
    ready_next: bool = False

    @property
    def display_name(self) -> str:
        return f"{self.name} #{self.tag}" if self.tag else self.name

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "tag": self.tag,
            "isHost": self.is_host,
            "isBot": self.is_bot,
            "botDifficulty": self.bot_difficulty,
            "score": self.score,
            "connected": self.connected,
            "readyNext": self.ready_next,
        }


@dataclass
class WordEvaluation:
    raw: str
    normalized: str
    points: int
    status: WordStatus
    auto_points: int = 0
    veto_votes: set[str] = field(default_factory=set)
    score_votes: dict[str, int] = field(default_factory=dict)

    def vote_counts(self) -> dict[str, int]:
        counts = {"0": 0, "5": 0, "10": 0}
        for val in self.score_votes.values():
            key = str(val)
            if key in counts:
                counts[key] += 1
        return counts

    def to_dict(self) -> dict:
        return {
            "raw": self.raw,
            "points": self.points,
            "autoPoints": self.auto_points,
            "status": self.status,
            "vetoVotes": sorted(self.veto_votes),
            "scoreVotes": dict(self.score_votes),
            "voteCounts": self.vote_counts(),
        }


@dataclass
class RoundData:
    round_number: int
    letter: str
    started_at: float
    ends_at: float | None = None
    spin_ends_at: float | None = None
    stopped_by: str | None = None
    stopped_by_name: str | None = None
    review_category_index: int = 0
    answers: dict[str, dict[str, str]] = field(default_factory=dict)
    evaluations: dict[str, dict[str, WordEvaluation]] = field(default_factory=dict)
    round_scores: dict[str, int] = field(default_factory=dict)
    locked: bool = False

    def to_summary_dict(
        self,
        include_all_answers: bool = False,
        visible_categories: set[str] | None = None,
    ) -> dict:
        data: dict = {
            "roundNumber": self.round_number,
            "letter": self.letter,
            "startedAt": self.started_at,
            "endsAt": self.ends_at,
            "spinEndsAt": self.spin_ends_at,
            "stoppedBy": self.stopped_by,
            "stoppedByName": self.stopped_by_name,
            "reviewCategoryIndex": self.review_category_index,
            "locked": self.locked,
            "roundScores": dict(self.round_scores),
        }
        if include_all_answers:
            if visible_categories is None:
                data["evaluations"] = {
                    pid: {cat: ev.to_dict() for cat, ev in cats.items()}
                    for pid, cats in self.evaluations.items()
                }
            else:
                data["evaluations"] = {
                    pid: {
                        cat: ev.to_dict()
                        for cat, ev in cats.items()
                        if cat in visible_categories
                    }
                    for pid, cats in self.evaluations.items()
                }
        return data


@dataclass
class Room:
    code: str
    mode: RoomMode
    config: GameConfig = field(default_factory=GameConfig)
    phase: RoomPhase = "waiting"
    players: dict[str, Player] = field(default_factory=dict)
    used_letters: list[str] = field(default_factory=list)
    rounds: list[RoundData] = field(default_factory=list)
    review_ends_at: float | None = None

    @property
    def current_round(self) -> RoundData | None:
        return self.rounds[-1] if self.rounds else None

    @property
    def connected_players(self) -> list[Player]:
        return [p for p in self.players.values() if p.connected]

    @property
    def human_players(self) -> list[Player]:
        return [p for p in self.players.values() if p.connected and not p.is_bot]

    @property
    def bot_players(self) -> list[Player]:
        return [p for p in self.players.values() if p.is_bot]

    def serialize(self, viewer_id: str | None = None) -> dict:
        current = self.current_round
        history = []
        for idx, rnd in enumerate(self.rounds):
            is_current = idx == len(self.rounds) - 1
            if not is_current or self.phase in ("round_summary", "finished"):
                entry = rnd.to_summary_dict(include_all_answers=True)
            elif self.phase == "review":
                visible_cats = set(
                    self.config.categories[: rnd.review_category_index + 1]
                )
                entry = rnd.to_summary_dict(
                    include_all_answers=True,
                    visible_categories=visible_cats,
                )
                if viewer_id:
                    entry["myAnswers"] = dict(rnd.answers.get(viewer_id, {}))
            else:
                entry = rnd.to_summary_dict(include_all_answers=False)
                if is_current and self.phase == "playing" and viewer_id:
                    entry["myAnswers"] = dict(rnd.answers.get(viewer_id, {}))
            history.append(entry)

        sorted_players = sorted(
            self.players.values(),
            key=lambda p: (-p.score, not p.is_host, p.name.lower()),
        )

        return {
            "code": self.code,
            "mode": self.mode,
            "phase": self.phase,
            "config": self.config.to_dict(),
            "players": [p.to_dict() for p in sorted_players],
            "currentRoundNumber": current.round_number if current else 0,
            "rounds": history,
            "reviewEndsAt": self.review_ends_at,
            "maxPlayers": MAX_PLAYERS_PER_ROOM,
            "playableLetters": list(PLAYABLE_LETTERS),
        }
