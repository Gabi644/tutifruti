from app.game import (
    can_call_basta,
    compute_voted_points,
    evaluate_round,
    is_valid_word_for_letter,
    normalize_word,
)
from app.models import GameConfig, Player, Room, RoundData


def test_normalize_word_spanish_accents() -> None:
    assert normalize_word("  Águila  ") == "aguila"
    assert normalize_word("Pingüino") == "pinguino"
    assert normalize_word("Ñandú") == "ñandu"
    assert normalize_word("  San   Martín ") == "san martin"


def test_valid_word_for_letter() -> None:
    assert is_valid_word_for_letter("Árbol", "A")
    assert is_valid_word_for_letter("arco", "A")
    assert not is_valid_word_for_letter("A", "A")
    assert not is_valid_word_for_letter("Barco", "A")
    assert not is_valid_word_for_letter("", "A")


def test_evaluate_round_unique_duplicate_and_invalid() -> None:
    cfg = GameConfig(categories=["Nombre", "Animal", "Color"])
    room = Room(
        code="ABC12",
        mode="private",
        config=cfg,
        players={
            "p1": Player(id="p1", name="Ana", is_host=True),
            "p2": Player(id="p2", name="Beto"),
        },
    )
    rnd = RoundData(
        round_number=1,
        letter="A",
        started_at=0,
        ends_at=90,
        answers={
            "p1": {"Nombre": "Ana", "Animal": "Águila", "Color": "Azul"},
            "p2": {"Nombre": "Andrés", "Animal": "Aguila", "Color": "Rojo"},
        },
    )
    room.rounds.append(rnd)
    evaluate_round(room, rnd)

    # Nombre: único para ambos (10 c/u)
    assert rnd.evaluations["p1"]["Nombre"].points == 10
    assert rnd.evaluations["p2"]["Nombre"].points == 10
    # Animal: repetido ignorando tilde (5 c/u)
    assert rnd.evaluations["p1"]["Animal"].points == 5
    assert rnd.evaluations["p1"]["Animal"].status == "duplicate"
    assert rnd.evaluations["p2"]["Animal"].points == 5
    # Color: p1 válido (10), p2 empieza con R (0)
    assert rnd.evaluations["p1"]["Color"].points == 10
    assert rnd.evaluations["p2"]["Color"].points == 0
    assert rnd.evaluations["p2"]["Color"].status == "invalid"

    assert room.players["p1"].score == 25
    assert room.players["p2"].score == 15


def test_veto_invalidates_word_and_upgrades_remaining_duplicate() -> None:
    cfg = GameConfig(categories=["Animal"])
    room = Room(
        code="VETO1",
        mode="private",
        config=cfg,
        players={
            "p1": Player(id="p1", name="Ana", is_host=True),
            "p2": Player(id="p2", name="Beto"),
        },
    )
    rnd = RoundData(
        round_number=1,
        letter="A",
        started_at=0,
        ends_at=90,
        answers={
            "p1": {"Animal": "Alce"},
            "p2": {"Animal": "Alce"},
        },
    )
    room.rounds.append(rnd)
    evaluate_round(room, rnd)
    assert rnd.evaluations["p1"]["Animal"].points == 5
    assert rnd.evaluations["p2"]["Animal"].points == 5

    # p1 tacha la respuesta de p2
    rnd.evaluations["p2"]["Animal"].veto_votes.add("p1")
    evaluate_round(room, rnd)

    assert rnd.evaluations["p2"]["Animal"].points == 0
    assert rnd.evaluations["p2"]["Animal"].status == "invalid"
    assert rnd.evaluations["p1"]["Animal"].points == 10
    assert rnd.evaluations["p1"]["Animal"].status == "unique"


def test_can_call_basta() -> None:
    cats = ["Nombre", "Animal"]
    assert can_call_basta({"Nombre": "Martín", "Animal": "Mono"}, cats, "M")
    assert not can_call_basta({"Nombre": "Martín", "Animal": ""}, cats, "M")
    assert not can_call_basta({"Nombre": "Martín", "Animal": "Perro"}, cats, "M")


def test_no_timer_config_and_max_8_categories() -> None:
    cfg = GameConfig(
        categories=[f"Cat{i}" for i in range(12)],
        round_seconds=0,
    ).sanitized()
    assert cfg.round_seconds == 0
    assert len(cfg.categories) == 8


def test_compute_voted_points_majority_and_tie() -> None:
    assert compute_voted_points({}, fallback=10) == 10
    assert compute_voted_points({"p1": 5, "p2": 5, "p3": 10}, fallback=10) == 5
    assert compute_voted_points({"p1": 0, "p2": 0}, fallback=10) == 0
    # Empate entre 0 y 10 con sugerido 5/10 -> el más cercano al fallback
    assert compute_voted_points({"p1": 0, "p2": 10}, fallback=10) == 10
