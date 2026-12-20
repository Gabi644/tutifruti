import time

from fastapi.testclient import TestClient

from app.main import app


def test_health_endpoint() -> None:
    client = TestClient(app)
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"


def test_private_room_spin_basta_and_debate_review() -> None:
    client = TestClient(app)
    with client.websocket_connect("/ws") as ws1:
        ws1.send_json({
            "type": "create_room",
            "name": "Ana",
            "mode": "private",
            "config": {"categories": ["Nombre", "Animal"], "totalRounds": 1, "roundSeconds": 0},
        })
        joined1 = ws1.receive_json()
        assert joined1["type"] == "joined"
        p1_id = joined1["playerId"]
        code = joined1["room"]["code"]
        assert joined1["room"]["config"]["roundSeconds"] == 0

        with client.websocket_connect("/ws") as ws2:
            ws2.send_json({"type": "join_room", "name": "Sofi", "code": code})
            joined2 = ws2.receive_json()
            assert joined2["type"] == "joined"
            p2_id = joined2["playerId"]
            # Broadcast room_state to both
            ws1.receive_json()
            ws2.receive_json()

            # Host inicia la partida -> primero entra en spinning (ruleta de letra)
            ws1.send_json({"type": "start_game"})
            spin1 = ws1.receive_json()
            spin2 = ws2.receive_json()
            assert spin1["type"] == "round_spinning"
            assert spin2["type"] == "round_spinning"
            assert spin1["room"]["phase"] == "spinning"
            letter = spin1["room"]["rounds"][0]["letter"]

            # Esperar a que frene la ruleta y arranque la ronda
            start1 = ws1.receive_json()
            start2 = ws2.receive_json()
            assert start1["type"] == "round_started"
            assert start2["type"] == "round_started"
            assert start1["room"]["rounds"][0]["endsAt"] is None

            # p2 envía respuestas y p1 canta ¡Tutti Frutti!
            ws2.send_json({
                "type": "update_answers",
                "answers": {"Nombre": f"{letter}na", "Animal": f"{letter}lce"},
            })
            ws1.send_json({
                "type": "call_basta",
                "answers": {"Nombre": f"{letter}lberto", "Animal": f"{letter}lce"},
            })

            lock1 = ws1.receive_json()
            lock2 = ws2.receive_json()
            assert lock1["type"] == "round_locking"
            assert lock2["type"] == "round_locking"

            rev1 = ws1.receive_json()
            rev2 = ws2.receive_json()
            assert rev1["type"] == "round_review"
            assert rev2["type"] == "round_review"
            assert rev1["room"]["phase"] == "review"
            assert rev1["room"]["rounds"][0]["reviewCategoryIndex"] == 0
            # Solo la primera categoría es visible durante el debate inicial
            assert "Nombre" in rev1["room"]["rounds"][0]["evaluations"][p1_id]
            assert "Animal" not in rev1["room"]["rounds"][0]["evaluations"][p1_id]

            # p2 (quien NO cantó ¡Tutti Frutti!) no puede avanzar categoría
            ws2.send_json({"type": "advance_review"})
            err = ws2.receive_json()
            assert err["type"] == "error"

            # Votan 5 puntos para p2 en "Nombre"
            ws1.send_json({
                "type": "vote_score",
                "targetPlayerId": p2_id,
                "category": "Nombre",
                "points": 5,
            })
            v1 = ws1.receive_json()
            ws2.receive_json()
            assert v1["room"]["rounds"][0]["evaluations"][p2_id]["Nombre"]["points"] == 5

            # p1 (quien cantó ¡Tutti Frutti!) pasa a la siguiente categoría ("Animal")
            ws1.send_json({"type": "advance_review"})
            adv1 = ws1.receive_json()
            ws2.receive_json()
            assert adv1["room"]["rounds"][0]["reviewCategoryIndex"] == 1
            assert "Animal" in adv1["room"]["rounds"][0]["evaluations"][p1_id]

            # Avanzar tras la última categoría muestra el resumen de puntos de la ronda
            ws1.send_json({"type": "advance_review"})
            sum1 = ws1.receive_json()
            sum2 = ws2.receive_json()
            assert sum1["type"] == "round_summary"
            assert sum2["type"] == "round_summary"
            assert sum1["room"]["phase"] == "round_summary"
            assert "Animal" in sum1["room"]["rounds"][0]["evaluations"][p1_id]

            # Continuar desde el resumen termina la partida (totalRounds=1)
            ws1.send_json({"type": "continue_round"})
            fin1 = ws1.receive_json()
            ws2.receive_json()
            assert fin1["type"] == "game_finished"
            assert fin1["room"]["phase"] == "finished"
            time.sleep(0.05)


def test_public_quick_match_joins_same_room() -> None:
    client = TestClient(app)
    with client.websocket_connect("/ws") as ws1:
        ws1.send_json({"type": "quick_match", "name": "Uno"})
        j1 = ws1.receive_json()
        assert j1["type"] == "joined"
        assert j1["room"]["mode"] == "public"
        code = j1["room"]["code"]

        with client.websocket_connect("/ws") as ws2:
            ws2.send_json({"type": "list_public_rooms"})
            listing = ws2.receive_json()
            assert listing["type"] == "public_rooms"
            found = [r for r in listing["rooms"] if r["code"] == code]
            assert len(found) == 1
            assert found[0]["players"] == 1
            assert found[0]["totalRounds"] == 5
            assert found[0]["roundSeconds"] == 0
            assert len(found[0]["categories"]) == 6

            ws2.send_json({"type": "quick_match", "name": "Dos"})
            j2 = ws2.receive_json()
            assert j2["type"] == "joined"
            assert j2["room"]["code"] == code
