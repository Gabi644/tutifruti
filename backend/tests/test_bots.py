import asyncio

from fastapi.testclient import TestClient

from app.bot_dictionary import DICTIONARY, resolve_category_key
from app.bots import DIFFICULTY_PROFILES, build_bot_plans_for_round
from app.game import is_valid_word_for_letter
from app.main import app
from app.models import DEFAULT_CATEGORIES, PLAYABLE_LETTERS


def test_dictionary_has_20_valid_entries_per_letter() -> None:
    for cat_key, by_letter in DICTIONARY.items():
        for letter in PLAYABLE_LETTERS:
            words = by_letter.get(letter, [])
            assert len(words) == 20, f"{cat_key}[{letter}] tiene {len(words)} palabras (esperadas 20)"
            for word in words:
                assert is_valid_word_for_letter(word, letter), (
                    f"Palabra inválida en {cat_key}[{letter}]: {word}"
                )


def test_default_categories_resolve_to_dictionary() -> None:
    for cat in DEFAULT_CATEGORIES:
        assert resolve_category_key(cat) is not None


def test_bot_plans_respect_difficulty_timing() -> None:
    plans = asyncio.run(
        build_bot_plans_for_round(
            letter="M",
            categories=["Nombre", "Animal", "Color"],
            bots=[("b_easy", "facil"), ("b_med", "medio"), ("b_hard", "dificil")],
        )
    )
    assert set(plans.keys()) == {"b_easy", "b_med", "b_hard"}
    for bot_id, diff in [("b_easy", "facil"), ("b_med", "medio"), ("b_hard", "dificil")]:
        prof = DIFFICULTY_PROFILES[diff]
        plan = plans[bot_id]
        assert len(plan.schedule) == 3
        for _, delay in plan.schedule:
            assert prof.per_cat_min <= delay <= prof.per_cat_max


def test_ws_add_remove_bot_and_early_human_basta() -> None:
    client = TestClient(app)
    with client.websocket_connect("/ws") as ws:
        ws.send_json({
            "type": "create_room",
            "name": "Host",
            "mode": "private",
            "config": {"categories": ["Nombre", "Animal"], "totalRounds": 1, "roundSeconds": 0},
        })
        joined = ws.receive_json()
        assert joined["type"] == "joined"

        # Agregar un bot fácil
        ws.send_json({"type": "add_bot", "difficulty": "facil"})
        state = ws.receive_json()
        bots = [p for p in state["room"]["players"] if p["isBot"]]
        assert len(bots) == 1
        bot_id = bots[0]["id"]
        assert bots[0]["botDifficulty"] == "facil"

        # Iniciar partida -> ruleta -> playing
        ws.send_json({"type": "start_game"})
        spin = ws.receive_json()
        assert spin["type"] == "round_spinning"
        letter = spin["room"]["rounds"][0]["letter"]

        started = ws.receive_json()
        assert started["type"] == "round_started"

        # El humano corta inmediatamente (antes de los 5.5s mínimos del bot fácil)
        ws.send_json({
            "type": "call_basta",
            "answers": {"Nombre": f"{letter}na", "Animal": f"{letter}lce"},
        })
        assert ws.receive_json()["type"] == "round_locking"
        rev = ws.receive_json()
        assert rev["type"] == "round_review"
        # Como el humano cortó al instante, el bot fácil aún no completó la primera categoría
        bot_eval = rev["room"]["rounds"][0]["evaluations"][bot_id]["Nombre"]
        assert bot_eval["raw"] == ""
        assert bot_eval["points"] == 0


def test_bot_calling_basta_transitions_to_review(monkeypatch) -> None:
    """Regresión: cuando un bot canta ¡Tutti Frutti!, la sala debe pasar a round_review."""
    from app import bots as bots_module
    from app.bots import DifficultyProfile

    monkeypatch.setitem(
        bots_module.DIFFICULTY_PROFILES,
        "dificil",
        DifficultyProfile(
            per_cat_min=0.05,
            per_cat_max=0.05,
            blank_chance=0.0,
            basta_delay_min=0.05,
            basta_delay_max=0.05,
            label="Difícil",
        ),
    )

    client = TestClient(app)
    with client.websocket_connect("/ws") as ws:
        ws.send_json({
            "type": "create_room",
            "name": "Host",
            "mode": "private",
            "config": {"categories": ["Nombre", "Animal"], "totalRounds": 1, "roundSeconds": 0},
        })
        assert ws.receive_json()["type"] == "joined"

        ws.send_json({"type": "add_bot", "difficulty": "dificil"})
        state = ws.receive_json()
        bot_id = [p for p in state["room"]["players"] if p["isBot"]][0]["id"]

        ws.send_json({"type": "start_game"})
        assert ws.receive_json()["type"] == "round_spinning"
        assert ws.receive_json()["type"] == "round_started"

        lock = ws.receive_json()
        assert lock["type"] == "round_locking"
        assert lock["room"]["rounds"][0]["stoppedBy"] == bot_id

        rev = ws.receive_json()
        assert rev["type"] == "round_review"
        assert rev["room"]["phase"] == "review"
        assert rev["room"]["rounds"][0]["evaluations"][bot_id]["Nombre"]["raw"] != ""
