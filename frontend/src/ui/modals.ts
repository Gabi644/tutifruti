import type { MatchHistoryItem, PublicRoomSummary } from "../types";
import { escapeHtml, formatShortDate } from "../utils";

export function renderHistoryModal(items: MatchHistoryItem[]): string {
  const listHtml =
    items.length === 0
      ? `<p class="muted">Todavía no terminaste ninguna partida en este navegador.</p>`
      : `
      <ul class="history-list">
        ${items
          .map(
            (item) => `
          <li class="history-item">
            <div>
              <div>
                <strong>#${item.rank}</strong> de ${item.totalPlayers} ·
                ${item.mode === "private" ? "Privada" : "Online"} (${escapeHtml(item.roomCode)})
              </div>
              <div class="history-meta">
                ${escapeHtml(formatShortDate(item.playedAt))} · Letras: ${escapeHtml(item.letters.join(", "))}
              </div>
            </div>
            <div class="history-score">${item.score} pts</div>
          </li>
        `,
          )
          .join("")}
      </ul>
    `;

  return `
    <div class="modal-backdrop" data-close-modal>
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Historial de partidas">
        <div class="modal-header">
          <h3>Historial local</h3>
          <button type="button" class="pencil-btn pencil-btn-ghost" data-close-modal-btn>
            Cerrar
          </button>
        </div>

        ${listHtml}

        ${
          items.length > 0
            ? `
          <div style="display: flex; justify-content: flex-end; margin-top: 16px;">
            <button id="btn-clear-history" type="button" class="pencil-btn pencil-btn-ghost">
              Borrar historial
            </button>
          </div>
        `
            : ""
        }
      </div>
    </div>
  `;
}

export function renderPublicRoomsModal(
  rooms: PublicRoomSummary[],
  loading: boolean,
): string {
  let contentHtml = "";
  if (loading) {
    contentHtml = `<p class="muted">Buscando salas públicas abiertas...</p>`;
  } else if (rooms.length === 0) {
    contentHtml = `
      <p class="muted">
        No hay salas públicas esperando en este momento. ¡Podés crear una para que otros se sumen!
      </p>
    `;
  } else {
    contentHtml = `
      <ul class="public-room-list">
        ${rooms
          .map((r) => {
            const timeLabel =
              r.roundSeconds === 0 ? "Sin tiempo" : `${r.roundSeconds} seg / letra`;
            const catsHtml = r.categories
              .map((c) => `<span class="public-cat-pill">${escapeHtml(c)}</span>`)
              .join("");
            return `
            <li class="public-room-item">
              <div class="public-room-top">
                <div>
                  <strong style="font-family: var(--font-title); font-size: 1.55rem; color: var(--ink-blue);">
                    Sala ${escapeHtml(r.code)}
                  </strong>
                  <span class="muted" style="font-size: 0.92rem;"> · de ${escapeHtml(r.hostName)}</span>
                </div>
                <button
                  type="button"
                  class="pencil-btn pencil-btn-primary"
                  data-join-public="${escapeHtml(r.code)}"
                >
                  Entrar
                </button>
              </div>
              <div class="public-room-meta">
                <span>${r.players}/${r.maxPlayers} jugadores</span>
                <span>· ${r.totalRounds} letras</span>
                <span>· ${timeLabel}</span>
              </div>
              <div class="public-room-cats">
                ${catsHtml}
              </div>
            </li>
          `;
          })
          .join("")}
      </ul>
    `;
  }

  return `
    <div class="modal-backdrop" data-close-modal>
      <div class="modal-card" style="max-width: 620px;" role="dialog" aria-modal="true" aria-label="Salas públicas abiertas">
        <div class="modal-header">
          <h3>Salas públicas</h3>
          <div style="display: flex; gap: 8px;">
            <button id="btn-refresh-public" type="button" class="pencil-btn pencil-btn-ghost">
              Actualizar
            </button>
            <button type="button" class="pencil-btn pencil-btn-ghost" data-close-modal-btn>
              Cerrar
            </button>
          </div>
        </div>

        ${contentHtml}

        <div style="display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-top: 16px; padding-top: 12px; border-top: 1.5px dashed rgba(47, 45, 42, 0.25);">
          <button id="btn-modal-quick-match" type="button" class="pencil-btn pencil-btn-ghost">
            Partida rápida
          </button>
          <button id="btn-modal-create-public" type="button" class="pencil-btn pencil-btn-primary">
            Crear sala pública
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderSettingsModal(serverUrl: string): string {
  return `
    <div class="modal-backdrop" data-close-modal>
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Configuración del servidor">
        <div class="modal-header">
          <h3>Servidor de salas</h3>
          <button type="button" class="pencil-btn pencil-btn-ghost" data-close-modal-btn>
            Cerrar
          </button>
        </div>

        <form id="settings-form" style="display: flex; flex-direction: column; gap: 14px;">
          <div>
            <label for="server-url-input" class="muted">Dirección WebSocket del backend:</label>
            <input
              id="server-url-input"
              class="pencil-input"
              type="text"
              value="${escapeHtml(serverUrl)}"
              placeholder="ws://localhost:8500/ws"
              autocomplete="off"
            />
          </div>

          <p class="muted" style="margin: 0; font-size: 0.92rem;">
            Se guarda solo en este navegador. Por defecto apunta al backend local en el puerto 8500.
          </p>

          <div style="display: flex; justify-content: flex-end; gap: 10px;">
            <button id="btn-reset-server" type="button" class="pencil-btn pencil-btn-ghost">
              Restaurar
            </button>
            <button type="submit" class="pencil-btn pencil-btn-primary">
              Guardar
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}
