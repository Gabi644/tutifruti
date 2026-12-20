import type { ConnectionStatus } from "../ws";
import { escapeHtml } from "../utils";

export interface LobbyRenderOptions {
  playerName: string;
  historyCount: number;
  connectionStatus: ConnectionStatus;
  busy: boolean;
}

export function renderLobby(opts: LobbyRenderOptions): string {
  const statusLabel =
    opts.connectionStatus === "connected"
      ? "Servidor conectado"
      : opts.connectionStatus === "connecting"
        ? "Conectando..."
        : "Listo para conectar";

  return `
    <div class="lobby-wrap">
      <header class="brand-header">
        <h1 class="brand-title">Tutti Frutti</h1>
        <svg class="brand-underline" viewBox="0 0 220 14" fill="none" aria-hidden="true">
          <path
            d="M4 9 C55 3, 120 12, 216 5"
            stroke="#2f2d2a"
            stroke-width="2.4"
            stroke-linecap="round"
            filter="url(#pencil-wobble)"
          />
        </svg>
        <p class="brand-subtitle">Una hoja, un lápiz y salas online sin vueltas.</p>
      </header>

      <div class="name-bar">
        <label for="player-name-input">Tu nombre en la hoja:</label>
        <input
          id="player-name-input"
          class="pencil-input"
          type="text"
          maxlength="20"
          placeholder="Usuario"
          value="${escapeHtml(opts.playerName)}"
          autocomplete="off"
        />
      </div>

      <div class="mode-grid">
        <section class="pencil-box mode-card">
          <div>
            <h2>Búsqueda Online</h2>
            <p>
              Explorá las salas públicas abiertas para ver jugadores, categorías, tiempo y letras, o creá la tuya.
            </p>
          </div>
          <div style="display: flex; flex-direction: column; gap: 10px;">
            <button
              id="btn-browse-public"
              class="pencil-btn pencil-btn-primary"
              ${opts.busy ? "disabled" : ""}
            >
              Buscar salas públicas
            </button>
            <button
              id="btn-create-public"
              class="pencil-btn"
              ${opts.busy ? "disabled" : ""}
            >
              Crear sala pública
            </button>
          </div>
        </section>

        <section class="pencil-box pencil-box-alt mode-card">
          <div>
            <h2>Sala Privada</h2>
            <p>
              Jugá con amigos compartiendo un código corto de sala. Sin cuentas ni registros.
            </p>
          </div>

          <button
            id="btn-create-private"
            class="pencil-btn pencil-btn-primary"
            ${opts.busy ? "disabled" : ""}
          >
            Crear sala privada
          </button>

          <div class="divider-sketch">o entrá con código</div>

          <form id="join-code-form" class="join-row">
            <input
              id="room-code-input"
              class="pencil-input code-input"
              type="text"
              maxlength="6"
              placeholder="ABC12"
              autocomplete="off"
              aria-label="Código de sala"
            />
            <button
              type="submit"
              class="pencil-btn"
              ${opts.busy ? "disabled" : ""}
            >
              Entrar
            </button>
          </form>
        </section>
      </div>

      <footer class="lobby-footer">
        <div class="status-pill">
          <span class="status-dot ${opts.connectionStatus}"></span>
          <span>${statusLabel}</span>
        </div>

        <div style="display: flex; gap: 10px; flex-wrap: wrap;">
          <button id="btn-open-history" class="pencil-btn pencil-btn-ghost">
            Historial (${opts.historyCount})
          </button>
          <button id="btn-open-settings" class="pencil-btn pencil-btn-ghost">
            Servidor
          </button>
        </div>
      </footer>
    </div>
  `;
}
