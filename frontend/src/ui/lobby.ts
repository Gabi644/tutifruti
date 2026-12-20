import type { ConnectionStatus } from "../ws";
import { escapeHtml } from "../utils";

export type ServerWarmupState = "waking" | "ready" | "error";

export interface LobbyRenderOptions {
  playerName: string;
  historyCount: number;
  connectionStatus: ConnectionStatus;
  serverState: ServerWarmupState;
  warmupSlow: boolean;
  busy: boolean;
}

export function renderLobby(opts: LobbyRenderOptions): string {
  const actionsDisabled = opts.busy || opts.serverState !== "ready";

  const dotClass =
    opts.connectionStatus === "connected" || opts.serverState === "ready"
      ? "connected"
      : opts.serverState === "waking" || opts.connectionStatus === "connecting"
        ? "connecting"
        : "disconnected";

  const statusLabel =
    opts.connectionStatus === "connected"
      ? "Servidor conectado"
      : opts.serverState === "waking"
        ? "Levantando servidor..."
        : opts.serverState === "ready"
          ? "Servidor listo"
          : "Sin conexión al servidor";

  let serverBannerHtml = "";
  if (opts.serverState === "waking") {
    serverBannerHtml = `
      <div class="server-banner waking" role="status">
        <span class="status-dot connecting"></span>
        <span>
          ${
            opts.warmupSlow
              ? "Levantando los servidores... la primera vez puede tardar entre 30 y 50 segundos. Cuando se ponga en verde ya podés crear o buscar salas."
              : "Conectando con el servidor de salas... un segundo y ya podés jugar."
          }
        </span>
      </div>
    `;
  } else if (opts.serverState === "error") {
    serverBannerHtml = `
      <div class="server-banner error" role="alert">
        <span class="status-dot disconnected"></span>
        <span>No se pudo despertar el servidor. Verificá que esté activo o revisá la URL en <strong>Servidor</strong>.</span>
        <button id="btn-retry-warmup" type="button" class="pencil-btn pencil-btn-ghost">
          Reintentar
        </button>
      </div>
    `;
  }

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

      ${serverBannerHtml}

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
              ${actionsDisabled ? "disabled" : ""}
            >
              Buscar salas públicas
            </button>
            <button
              id="btn-create-public"
              class="pencil-btn"
              ${actionsDisabled ? "disabled" : ""}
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
            ${actionsDisabled ? "disabled" : ""}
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
              ${actionsDisabled ? "disabled" : ""}
            >
              Entrar
            </button>
          </form>
        </section>
      </div>

      <footer class="lobby-footer">
        <div class="status-pill">
          <span class="status-dot ${dotClass}"></span>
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
