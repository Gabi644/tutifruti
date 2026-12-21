import type { CategorySetItem, RoomState } from "../types";
import { escapeHtml, formatPlayerTagHtml } from "../utils";

export function renderWaitingRoom(
  room: RoomState,
  myId: string,
  savedSets: CategorySetItem[],
): string {
  const me = room.players.find((p) => p.id === myId);
  const isHost = Boolean(me?.isHost);
  const modeLabel = room.mode === "private" ? "Sala Privada" : "Sala Online";
  const maxCats = 8;

  const playersHtml = room.players
    .map(
      (p) => `
      <li>
        <span>
          ${formatPlayerTagHtml(p.name, p.tag, p.isBot, p.botDifficulty)}
          ${p.id === myId ? '<span class="muted">(vos)</span>' : ""}
        </span>
        ${
          p.isHost
            ? '<span class="host-star" title="Anfitrión">★ Anfitrión</span>'
            : isHost && p.isBot
              ? `<button type="button" class="pencil-btn pencil-btn-ghost" data-remove-bot="${escapeHtml(p.id)}" title="Quitar bot" style="padding: 1px 8px; font-size: 0.85rem;">Quitar</button>`
              : ""
        }
      </li>
    `,
    )
    .join("");

  const totalCats = room.config.categories.length;
  const categoriesHtml = room.config.categories
    .map(
      (cat, idx) => `
      <span class="cat-chip">
        ${
          isHost
            ? `<button type="button" class="chip-arrow" data-move-cat="${idx}" data-move-dir="-1" title="Mover a la izquierda" ${idx === 0 ? "disabled" : ""}>←</button>`
            : ""
        }
        <span>${escapeHtml(cat)}</span>
        ${
          isHost
            ? `<button type="button" class="chip-arrow" data-move-cat="${idx}" data-move-dir="1" title="Mover a la derecha" ${idx === totalCats - 1 ? "disabled" : ""}>→</button>`
            : ""
        }
        ${
          isHost && totalCats > 2
            ? `<button type="button" data-remove-cat="${idx}" title="Quitar columna">×</button>`
            : ""
        }
      </span>
    `,
    )
    .join("");

  const roundOptions = [3, 5, 7, 10]
    .map(
      (n) =>
        `<option value="${n}" ${room.config.totalRounds === n ? "selected" : ""}>${n} letras</option>`,
    )
    .join("");

  const timeValues: Array<{ value: number; label: string }> = [
    { value: 0, label: "Sin tiempo (hasta ¡Tutti Frutti!)" },
    { value: 45, label: "45 seg" },
    { value: 60, label: "60 seg" },
    { value: 90, label: "90 seg" },
    { value: 120, label: "120 seg" },
  ];

  const timeOptions = timeValues
    .map(
      (t) =>
        `<option value="${t.value}" ${room.config.roundSeconds === t.value ? "selected" : ""}>${t.label}</option>`,
    )
    .join("");

  const currentTimeLabel =
    room.config.roundSeconds === 0
      ? "Sin tiempo"
      : `${room.config.roundSeconds} seg`;

  const savedSetsHtml =
    isHost && savedSets.length > 0
      ? `
      <div class="saved-sets">
        <div class="muted" style="font-size: 0.9rem;">Sets de categorías usados antes:</div>
        <div class="saved-sets-list">
          ${savedSets
            .map(
              (set) => `
            <span class="saved-set-chip" title="${escapeHtml(set.categories.join(" · "))}">
              <button type="button" class="load-set-btn" data-load-set="${escapeHtml(set.id)}">
                ${escapeHtml(set.name)} (${set.categories.length})
              </button>
              <button type="button" class="del-set-btn" data-delete-set="${escapeHtml(set.id)}" title="Borrar set">×</button>
            </span>
          `,
            )
            .join("")}
        </div>
      </div>
    `
      : "";

  return `
    <div>
      <header class="room-header">
        <div class="room-code-badge">
          <span class="mode-tag">${modeLabel}</span>
          <span class="room-code-text">${escapeHtml(room.code)}</span>
          <button id="btn-copy-code" class="pencil-btn pencil-btn-ghost" type="button">
            Copiar código
          </button>
        </div>

        <button id="btn-leave-room" class="pencil-btn pencil-btn-ghost" type="button">
          ← Salir
        </button>
      </header>

      <div class="waiting-grid">
        <section class="pencil-box">
          <h2 style="font-family: var(--font-title); font-size: 1.9rem; margin: 0;">
            Jugadores (${room.players.length}/${room.maxPlayers})
          </h2>
          <ul class="player-roster">
            ${playersHtml}
          </ul>
          ${
            isHost && room.players.length < room.maxPlayers
              ? `
            <form id="add-bot-form" class="add-bot-row">
              <select id="bot-difficulty-select" class="pencil-select" aria-label="Dificultad del bot">
                <option value="facil">Bot Fácil</option>
                <option value="medio" selected>Bot Medio</option>
                <option value="dificil">Bot Difícil</option>
              </select>
              <button type="submit" class="pencil-btn pencil-btn-ghost">
                + Agregar bot
              </button>
            </form>
          `
              : ""
          }
          ${
            room.players.length === 1
              ? `<p class="muted" style="margin: 12px 0 0; font-size: 0.94rem;">
                  Compartí el código, agregá bots o iniciá solo para practicar.
                </p>`
              : ""
          }
        </section>

        <section class="pencil-box pencil-box-alt">
          <h2 style="font-family: var(--font-title); font-size: 1.9rem; margin: 0;">
            Reglas de esta hoja
          </h2>

          <div class="config-form">
            <div class="config-row">
              <label for="cfg-rounds">Cantidad de filas (letras):</label>
              ${
                isHost
                  ? `<select id="cfg-rounds" class="pencil-select">${roundOptions}</select>`
                  : `<strong>${room.config.totalRounds} letras</strong>`
              }
            </div>

            <div class="config-row">
              <label for="cfg-seconds">Tiempo por letra:</label>
              ${
                isHost
                  ? `<select id="cfg-seconds" class="pencil-select">${timeOptions}</select>`
                  : `<strong>${currentTimeLabel}</strong>`
              }
            </div>

            <div>
              <div class="muted" style="font-size: 0.96rem;">
                Columnas de la tabla (${totalCats}/${maxCats}):
                ${isHost ? '<span style="font-size: 0.85rem;">usá ← → para ordenar</span>' : ""}
              </div>
              <div class="cat-chips">${categoriesHtml}</div>
              ${
                isHost && totalCats < maxCats
                  ? `
                <form id="add-cat-form" class="join-row" style="margin-top: 10px;">
                  <input
                    id="new-cat-input"
                    class="pencil-input"
                    type="text"
                    maxlength="22"
                    placeholder="Agregar categoría (ej. Marca)"
                    autocomplete="off"
                  />
                  <button type="submit" class="pencil-btn pencil-btn-ghost">+ Sumar</button>
                </form>
              `
                  : isHost
                    ? `<p class="muted" style="margin: 8px 0 0; font-size: 0.88rem;">Llegaste al máximo de ${maxCats} categorías.</p>`
                    : ""
              }
              ${
                isHost
                  ? `<div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">
                      <button id="btn-save-set" type="button" class="pencil-btn pencil-btn-ghost">
                        Guardar este set
                      </button>
                    </div>`
                  : ""
              }
              ${savedSetsHtml}
            </div>
          </div>
        </section>
      </div>

      <div style="display: flex; justify-content: center; margin-top: 8px;">
        ${
          isHost
            ? `<button id="btn-start-game" class="pencil-btn pencil-btn-accent" type="button">
                ¡Empezar partida!
              </button>`
            : `<p class="muted" style="font-size: 1.15rem;">
                Esperando a que el anfitrión inicie la partida...
              </p>`
        }
      </div>
    </div>
  `;
}
