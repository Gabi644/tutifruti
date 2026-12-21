from __future__ import annotations

import json
import logging
import os
import random
from dataclasses import dataclass
from typing import Literal

import httpx

from .bot_dictionary import DICTIONARY, resolve_category_key
from .game import is_valid_word_for_letter

logger = logging.getLogger(__name__)

BotDifficulty = Literal["facil", "medio", "dificil"]

BOT_NAMES: list[str] = [
    "Bot Luna",
    "Bot Mateo",
    "Bot Sofía",
    "Bot Nico",
    "Bot Clara",
    "Bot Enzo",
    "Bot Vera",
    "Bot Tomás",
]

GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b"


@dataclass(frozen=True)
class DifficultyProfile:
    per_cat_min: float
    per_cat_max: float
    blank_chance: float
    basta_delay_min: float
    basta_delay_max: float
    label: str


DIFFICULTY_PROFILES: dict[BotDifficulty, DifficultyProfile] = {
    "facil": DifficultyProfile(
        per_cat_min=5.5,
        per_cat_max=9.5,
        blank_chance=0.16,
        basta_delay_min=1.5,
        basta_delay_max=3.0,
        label="Fácil",
    ),
    "medio": DifficultyProfile(
        per_cat_min=3.2,
        per_cat_max=5.8,
        blank_chance=0.06,
        basta_delay_min=0.9,
        basta_delay_max=1.8,
        label="Medio",
    ),
    "dificil": DifficultyProfile(
        per_cat_min=1.8,
        per_cat_max=3.4,
        blank_chance=0.0,
        basta_delay_min=0.4,
        basta_delay_max=1.0,
        label="Difícil",
    ),
}


@dataclass
class BotRoundPlan:
    bot_id: str
    difficulty: BotDifficulty
    answers: dict[str, str]
    schedule: list[tuple[str, float]]
    basta_delay: float


def normalize_difficulty(raw: str | None) -> BotDifficulty:
    val = (raw or "").strip().lower()
    if val in ("facil", "fácil", "easy"):
        return "facil"
    if val in ("dificil", "difícil", "hard"):
        return "dificil"
    return "medio"


def pick_bot_name(existing_names: set[str]) -> str:
    available = [n for n in BOT_NAMES if n not in existing_names]
    if available:
        return random.choice(available)
    return f"Bot {random.randint(10, 99)}"


def is_groq_enabled() -> bool:
    return bool(os.getenv("GROQ_API_KEY", "").strip())


def pick_local_word(
    category: str,
    letter: str,
    difficulty: BotDifficulty,
    used_in_round: set[str],
) -> str:
    """Elige una palabra del diccionario local respetando la dificultad y evitando repetir."""
    key = resolve_category_key(category)
    if not key:
        return ""
    words = DICTIONARY.get(key, {}).get(letter.upper(), [])
    if not words:
        return ""

    if difficulty == "facil":
        pool = words[:8]
    elif difficulty == "dificil":
        pool = words[6:] if len(words) > 6 else words
    else:
        pool = words

    fresh = [w for w in pool if w.lower() not in used_in_round]
    candidates = fresh if fresh else pool
    chosen = random.choice(candidates)
    used_in_round.add(chosen.lower())
    return chosen


def _extract_json_object(raw: str) -> dict | None:
    """Extrae el primer objeto JSON válido aunque venga envuelto en markdown."""
    text = (raw or "").strip()
    if not text:
        return None
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(text[start : end + 1])
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None
    return None


async def fetch_groq_bot_answers(
    letter: str,
    categories: list[str],
    bots: list[tuple[str, BotDifficulty]],
) -> dict[str, dict[str, str]]:
    """Consulta en una sola llamada a Groq para generar respuestas de todos los bots."""
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key or not bots:
        return {}

    model = os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL).strip() or DEFAULT_GROQ_MODEL
    bots_desc = [
        {
            "id": bot_id,
            "dificultad": DIFFICULTY_PROFILES[diff].label,
            "estilo": (
                "palabras muy comunes y simples"
                if diff == "facil"
                else "palabras creativas y poco repetidas"
                if diff == "dificil"
                else "palabras naturales de uso cotidiano"
            ),
        }
        for bot_id, diff in bots
    ]

    system_prompt = (
        "Sos un generador de respuestas para el juego Tutti Frutti (Stop) en español rioplatense/neutro. "
        "Respondé ÚNICAMENTE con un objeto JSON válido, sin markdown ni texto adicional."
    )
    user_prompt = (
        f"Letra de la ronda: '{letter.upper()}'.\n"
        f"Categorías exactas: {json.dumps(categories, ensure_ascii=False)}.\n"
        f"Jugadores bot: {json.dumps(bots_desc, ensure_ascii=False)}.\n\n"
        "Devolvé un JSON donde cada clave principal sea el 'id' de cada bot, "
        "y su valor sea un objeto con cada categoría exacta como clave y una palabra o frase corta "
        f"en español que empiece OBLIGATORIAMENTE con la letra '{letter.upper()}'. "
        "Intentá que distintos bots no repitan siempre las mismas palabras. "
        "Si una categoría no tiene respuesta obvia, devolvé string vacío \"\"."
    )

    body: dict = {
        "model": model,
        "temperature": 0.8,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    if "gpt-oss" in model:
        body["reasoning_effort"] = "low"

    try:
        logger.info(
            "Groq request: letter=%s model=%s bots=%d cats=%s",
            letter.upper(),
            model,
            len(bots),
            categories,
        )
        async with httpx.AsyncClient(timeout=5.5) as client:
            resp = await client.post(
                GROQ_API_URL,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            if resp.status_code >= 400:
                logger.warning(
                    "Groq HTTP %s: %s", resp.status_code, resp.text[:400]
                )
                return {}
            payload = resp.json()
            content = payload["choices"][0]["message"]["content"]
            parsed = _extract_json_object(content)
            if parsed is None:
                logger.warning("Groq devolvió JSON inválido: %s", content[:200])
                return {}

            validated: dict[str, dict[str, str]] = {}
            for bot_id, _ in bots:
                raw_bot_map = parsed.get(bot_id)
                if not isinstance(raw_bot_map, dict):
                    continue
                clean_map: dict[str, str] = {}
                for cat in categories:
                    val = raw_bot_map.get(cat)
                    if isinstance(val, str):
                        val_clean = val.strip()[:60]
                        if val_clean and is_valid_word_for_letter(val_clean, letter):
                            clean_map[cat] = val_clean
                validated[bot_id] = clean_map
            logger.info("Groq OK: validated=%s", validated)
            return validated
    except Exception as exc:
        logger.warning("Groq falló o excedió tiempo; usando diccionario local: %s", exc)
        return {}


async def build_bot_plans_for_round(
    letter: str,
    categories: list[str],
    bots: list[tuple[str, BotDifficulty]],
    use_groq: bool = True,
) -> dict[str, BotRoundPlan]:
    """Genera las respuestas y tiempos simulados para todos los bots de la ronda."""
    if not bots:
        return {}

    groq_answers = (
        await fetch_groq_bot_answers(letter, categories, bots) if use_groq else {}
    )
    used_per_category: dict[str, set[str]] = {cat: set() for cat in categories}
    plans: dict[str, BotRoundPlan] = {}

    for bot_id, diff in bots:
        profile = DIFFICULTY_PROFILES[diff]
        bot_groq = groq_answers.get(bot_id, {})
        answers: dict[str, str] = {}
        schedule: list[tuple[str, float]] = []

        for cat in categories:
            # Simular tiempo humano de pensar y escribir cada categoría
            delay = round(random.uniform(profile.per_cat_min, profile.per_cat_max), 2)
            schedule.append((cat, delay))

            # Según dificultad, el bot puede trabarse y dejar alguna categoría vacía
            if profile.blank_chance > 0 and random.random() < profile.blank_chance:
                answers[cat] = ""
                continue

            word = bot_groq.get(cat, "")
            if word:
                used_per_category[cat].add(word.lower())
            else:
                word = pick_local_word(cat, letter, diff, used_per_category[cat])
            answers[cat] = word

        basta_delay = round(
            random.uniform(profile.basta_delay_min, profile.basta_delay_max), 2
        )
        plans[bot_id] = BotRoundPlan(
            bot_id=bot_id,
            difficulty=diff,
            answers=answers,
            schedule=schedule,
            basta_delay=basta_delay,
        )

    return plans
