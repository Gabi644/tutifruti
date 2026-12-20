from __future__ import annotations

import random
import re
import unicodedata

from .models import PLAYABLE_LETTERS, VALID_VOTE_POINTS, Room, RoundData, WordEvaluation, WordStatus

_SPACE_RE = re.compile(r"\s+")
_ALPHA_RE = re.compile(r"[a-zñ]")


def normalize_word(text: str) -> str:
    """Normaliza una palabra para comparar respuestas en español (sin tildes, minúsculas)."""
    cleaned = _SPACE_RE.sub(" ", (text or "").strip()).lower()
    if not cleaned:
        return ""
    result_chars: list[str] = []
    for ch in cleaned:
        if ch == "ñ":
            result_chars.append("ñ")
        else:
            decomposed = unicodedata.normalize("NFD", ch)
            base = "".join(c for c in decomposed if unicodedata.category(c) != "Mn")
            result_chars.append(base)
    return "".join(result_chars).strip()


def is_valid_word_for_letter(raw: str, letter: str) -> bool:
    """Verifica que la palabra tenga al menos 2 letras y empiece con la letra de la ronda."""
    norm = normalize_word(raw)
    target = normalize_word(letter)
    if len(norm) < 2 or not target:
        return False
    if not norm.startswith(target):
        return False
    return bool(_ALPHA_RE.search(norm))


def pick_next_letter(used_letters: list[str]) -> str:
    available = [l for l in PLAYABLE_LETTERS if l not in used_letters]
    if not available:
        available = list(PLAYABLE_LETTERS)
    return random.choice(available)


def veto_threshold(player_count: int) -> int:
    """Cantidad mínima de votos de tachado para invalidar una palabra."""
    if player_count <= 2:
        return 1
    return (player_count // 2) + 1


def compute_voted_points(score_votes: dict[str, int], fallback: int) -> int:
    """Determina el puntaje ganador (0, 5 o 10) a partir de los votos en la sala de debate."""
    if not score_votes:
        return fallback
    counts = {v: 0 for v in VALID_VOTE_POINTS}
    for val in score_votes.values():
        if val in counts:
            counts[val] += 1
    max_votes = max(counts.values())
    if max_votes == 0:
        return fallback
    winners = [v for v, c in counts.items() if c == max_votes]
    if len(winners) == 1:
        return winners[0]
    # En empate, preferir el más cercano al puntaje sugerido automáticamente
    return min(winners, key=lambda v: (abs(v - fallback), -v))


def _status_for_points(raw: str, points: int) -> WordStatus:
    if not raw:
        return "empty"
    if points >= 10:
        return "unique"
    if points >= 5:
        return "duplicate"
    return "invalid"


def evaluate_round(room: Room, round_data: RoundData) -> None:
    """Calcula los puntajes de la ronda respetando sugerencias automáticas, vetos y votos 0/5/10."""
    player_ids = list(room.players.keys())
    categories = room.config.categories
    threshold = veto_threshold(max(1, len(room.connected_players)))

    # Preservar votos existentes si estamos recalculando durante revisión
    existing_vetos: dict[tuple[str, str], set[str]] = {}
    existing_score_votes: dict[tuple[str, str], dict[str, int]] = {}
    for pid, cats in round_data.evaluations.items():
        for cat, ev in cats.items():
            existing_vetos[(pid, cat)] = set(ev.veto_votes)
            existing_score_votes[(pid, cat)] = dict(ev.score_votes)

    # Paso 1: identificar candidatos válidos por categoría
    valid_counts: dict[str, dict[str, int]] = {cat: {} for cat in categories}
    raw_by_player: dict[str, dict[str, tuple[str, str, bool, set[str], dict[str, int]]]] = {}

    for pid in player_ids:
        raw_by_player[pid] = {}
        player_answers = round_data.answers.get(pid, {})
        for cat in categories:
            raw = (player_answers.get(cat) or "").strip()[:60]
            norm = normalize_word(raw)
            vetos = existing_vetos.get((pid, cat), set())
            score_votes = existing_score_votes.get((pid, cat), {})
            is_vetoed = len(vetos) >= threshold
            valid = bool(raw) and is_valid_word_for_letter(raw, round_data.letter) and not is_vetoed
            raw_by_player[pid][cat] = (raw, norm, valid, vetos, score_votes)
            if valid:
                valid_counts[cat][norm] = valid_counts[cat].get(norm, 0) + 1

    # Paso 2: asignar puntajes (voto de debate si existe, si no sugerencia automática)
    round_data.evaluations = {}
    round_data.round_scores = {}

    for pid in player_ids:
        round_data.evaluations[pid] = {}
        total_round = 0
        for cat in categories:
            raw, norm, valid, vetos, score_votes = raw_by_player[pid][cat]
            if not raw:
                auto_pts = 0
                ev = WordEvaluation(
                    raw="",
                    normalized="",
                    points=0,
                    status="empty",
                    auto_points=0,
                    veto_votes=vetos,
                    score_votes=score_votes,
                )
            else:
                if not valid:
                    auto_pts = 0
                else:
                    count = valid_counts[cat].get(norm, 0)
                    auto_pts = 10 if count == 1 else 5
                final_pts = compute_voted_points(score_votes, auto_pts)
                ev = WordEvaluation(
                    raw=raw,
                    normalized=norm,
                    points=final_pts,
                    status=_status_for_points(raw, final_pts),
                    auto_points=auto_pts,
                    veto_votes=vetos,
                    score_votes=score_votes,
                )
            round_data.evaluations[pid][cat] = ev
            total_round += ev.points
        round_data.round_scores[pid] = total_round

    recalculate_room_scores(room)


def recalculate_room_scores(room: Room) -> None:
    """Recalcula el puntaje acumulado de cada jugador desde rondas terminadas y categorías revisadas."""
    for player in room.players.values():
        player.score = 0
    for idx, rnd in enumerate(room.rounds):
        is_current = idx == len(room.rounds) - 1
        if is_current and room.phase == "review":
            # Sumar solo las categorías ya confirmadas (anteriores a la que se está debatiendo)
            confirmed_cats = room.config.categories[: rnd.review_category_index]
            for pid, cats in rnd.evaluations.items():
                if pid in room.players:
                    room.players[pid].score += sum(
                        cats[c].points for c in confirmed_cats if c in cats
                    )
        else:
            for pid, pts in rnd.round_scores.items():
                if pid in room.players:
                    room.players[pid].score += pts


def can_call_basta(answers: dict[str, str], categories: list[str], letter: str) -> bool:
    """Verifica que el jugador haya completado todas las categorías con palabras válidas."""
    for cat in categories:
        if not is_valid_word_for_letter(answers.get(cat, ""), letter):
            return False
    return True
