import "./styles/paper.css";
import {
  appendHistory,
  clearHistory,
  deleteCategorySet,
  getDefaultServerUrl,
  getHealthUrl,
  loadCategorySets,
  loadHistory,
  loadPreferences,
  saveCategorySet,
  savePreferences,
} from "./storage";
import type {
  CategorySetItem,
  MatchHistoryItem,
  PublicRoomSummary,
  RoomState,
  ServerMessage,
  UserPreferences,
} from "./types";
import { renderLobby, type ServerWarmupState } from "./ui/lobby";
import {
  renderHistoryModal,
  renderPublicRoomsModal,
  renderSettingsModal,
} from "./ui/modals";
import { renderWaitingRoom } from "./ui/room";
import {
  buildSpinnerSequence,
  renderGameSheet,
  renderMiniScores,
} from "./ui/sheet";
import { escapeHtml, formatSeconds, isValidForLetter } from "./utils";
import { type ConnectionStatus, GameSocket } from "./ws";

class TuttiFruttiApp {
  private root: HTMLElement;
  private prefs: UserPreferences;
  private history: MatchHistoryItem[];
  private savedSets: CategorySetItem[];
  private socket: GameSocket;
  private connectionStatus: ConnectionStatus = "disconnected";
  private serverState: ServerWarmupState = "waking";
  private warmupSlow = false;
  private warmupRunId = 0;
  private warmupSlowTimer: number | null = null;

  private myId: string | null = null;
  private room: RoomState | null = null;
  private serverOffsetMs = 0;

  private draftAnswers: Record<string, string> = {};
  private activeRoundRendered = 0;
  private lastRecordedMatchKey: string | null = null;

  private spinnerState: {
    roundNumber: number;
    letters: string[];
    targetIndex: number;
    startedAtMs: number;
  } | null = null;

  private modal: "none" | "history" | "settings" | "public_rooms" = "none";
  private publicRooms: PublicRoomSummary[] = [];
  private loadingPublicRooms = false;
  private busy = false;
  private toast: { text: string; kind: "info" | "error" } | null = null;
  private toastTimer: number | null = null;
  private syncTimer: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.prefs = loadPreferences();
    this.history = loadHistory();
    this.savedSets = loadCategorySets();
    this.socket = new GameSocket(
      this.prefs.serverUrl,
      (msg) => this.handleServerMessage(msg),
      (status) => {
        this.connectionStatus = status;
        if (!this.room) {
          this.render();
        }
      },
    );

    window.setInterval(() => this.tickCountdown(), 250);
    // Keep-alive silencioso cada 8 minutos para evitar que el backend se duerma jugando/debatiendo
    window.setInterval(() => this.sendSilentKeepAlive(), 8 * 60 * 1000);
    this.render();
    void this.warmUpServer();
  }

  private sendSilentKeepAlive(): void {
    const healthUrl = getHealthUrl(this.prefs.serverUrl);
    fetch(healthUrl, { method: "GET", cache: "no-store" }).catch(() => {
      // Silencioso por diseño
    });
    this.socket.sendIfConnected({ type: "ping" });
  }

  private async warmUpServer(): Promise<void> {
    const runId = ++this.warmupRunId;
    if (this.warmupSlowTimer) {
      window.clearTimeout(this.warmupSlowTimer);
      this.warmupSlowTimer = null;
    }

    this.serverState = "waking";
    this.warmupSlow = false;
    if (!this.room) this.render();

    this.warmupSlowTimer = window.setTimeout(() => {
      if (this.warmupRunId === runId && this.serverState === "waking") {
        this.warmupSlow = true;
        if (!this.room) this.render();
      }
    }, 2500);

    const healthUrl = getHealthUrl(this.prefs.serverUrl);
    const deadline = Date.now() + 75_000;

    while (Date.now() < deadline) {
      if (this.warmupRunId !== runId) return;
      try {
        const res = await fetch(healthUrl, { method: "GET", cache: "no-store" });
        if (res.ok) {
          if (this.warmupRunId !== runId) return;
          if (this.warmupSlowTimer) {
            window.clearTimeout(this.warmupSlowTimer);
            this.warmupSlowTimer = null;
          }
          const wasSlow = this.warmupSlow;
          this.serverState = "ready";
          this.warmupSlow = false;
          if (!this.room) this.render();
          if (wasSlow) {
            this.showToast("¡Servidor listo! Ya podés crear o buscar salas.", "info");
          }
          return;
        }
      } catch {
        // El servidor puede estar despertando; reintentar
      }
      await new Promise((resolve) => window.setTimeout(resolve, 4000));
    }

    if (this.warmupRunId === runId) {
      if (this.warmupSlowTimer) {
        window.clearTimeout(this.warmupSlowTimer);
        this.warmupSlowTimer = null;
      }
      this.serverState = "error";
      this.warmupSlow = false;
      if (!this.room) this.render();
    }
  }

  private showToast(text: string, kind: "info" | "error" = "info"): void {
    this.toast = { text, kind };
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.renderToastOnly();
    this.toastTimer = window.setTimeout(() => {
      this.toast = null;
      this.renderToastOnly();
    }, 3600);
  }

  private renderToastOnly(): void {
    const existing = document.querySelector(".toast");
    if (existing) existing.remove();
    if (!this.toast) return;
    const div = document.createElement("div");
    div.className = `toast ${this.toast.kind}`;
    div.textContent = this.toast.text;
    document.body.appendChild(div);
  }

  private getRemainingSeconds(): number {
    if (!this.room) return 0;
    const nowServer = (Date.now() + this.serverOffsetMs) / 1000;
    if (this.room.phase === "playing") {
      const rnd = this.room.rounds[this.room.rounds.length - 1];
      if (!rnd || rnd.endsAt === null) return 0;
      return Math.max(0, rnd.endsAt - nowServer);
    }
    if (this.room.phase === "review" && this.room.reviewEndsAt) {
      return Math.max(0, this.room.reviewEndsAt - nowServer);
    }
    return 0;
  }

  private tickCountdown(): void {
    if (!this.room || this.room.phase !== "playing") {
      return;
    }
    const rnd = this.room.rounds[this.room.rounds.length - 1];
    if (!rnd || rnd.endsAt === null) return;

    const timerEl = this.root.querySelector<HTMLElement>("[data-timer]");
    if (!timerEl) return;
    const sec = this.getRemainingSeconds();
    timerEl.textContent = formatSeconds(sec);
    timerEl.classList.toggle("urgent", sec <= 15);
  }

  private startSpinnerAnimation(): void {
    if (!this.spinnerState || !this.room) return;
    const rnd = this.room.rounds[this.room.rounds.length - 1];
    if (!rnd) return;

    const winEl = this.root.querySelector<HTMLElement>("[data-spinner-window]");
    const trackEl = this.root.querySelector<HTMLElement>("[data-spinner-track]");
    if (!winEl || !trackEl) return;

    const cellWidth = 84;
    const winWidth = winEl.clientWidth || 480;
    const centerOffset = winWidth / 2 - cellWidth / 2;
    const targetX = -(this.spinnerState.targetIndex * cellWidth - centerOffset);

    const nowServer = (Date.now() + this.serverOffsetMs) / 1000;
    const remainingMs = rnd.spinEndsAt
      ? Math.max(300, (rnd.spinEndsAt - nowServer) * 1000 - 350)
      : 2600;

    trackEl.style.transition = "none";
    trackEl.style.transform = `translateX(${centerOffset}px)`;
    // Forzar reflow para que la transición CSS se dispare suavemente
    void trackEl.offsetWidth;
    trackEl.style.transition = `transform ${Math.round(remainingMs)}ms cubic-bezier(0.12, 0.82, 0.22, 1)`;
    trackEl.style.transform = `translateX(${targetX}px)`;
  }

  private handleServerMessage(msg: ServerMessage): void {
    if (typeof msg.serverTime === "number") {
      this.serverOffsetMs = msg.serverTime * 1000 - Date.now();
    }

    if (msg.type === "error") {
      this.busy = false;
      this.loadingPublicRooms = false;
      this.showToast(msg.message || "Ocurrió un error.", "error");
      if (!this.room) this.render();
      return;
    }

    if (msg.type === "public_rooms") {
      this.busy = false;
      this.loadingPublicRooms = false;
      this.publicRooms = Array.isArray(msg.rooms) ? msg.rooms : [];
      if (this.modal === "public_rooms") {
        this.render();
      }
      return;
    }

    if (msg.type === "joined" && msg.playerId && msg.room) {
      this.busy = false;
      this.modal = "none";
      this.myId = msg.playerId;
      this.room = msg.room;
      this.activeRoundRendered = 0;
      this.spinnerState = null;
      this.draftAnswers = {};
      this.render();
      return;
    }

    if (!msg.room) return;

    const prevPhase = this.room?.phase;
    const prevRoundNum = this.room?.currentRoundNumber ?? 0;
    this.room = msg.room;

    if (msg.type === "round_spinning") {
      const rnd = this.room.rounds[this.room.rounds.length - 1];
      if (rnd) {
        // Guardar automáticamente el set de categorías usado en esta partida
        if (rnd.roundNumber === 1) {
          this.savedSets = saveCategorySet(this.room.config.categories);
        }
        const seq = buildSpinnerSequence(
          rnd.letter,
          this.room.playableLetters || [],
        );
        this.spinnerState = {
          roundNumber: rnd.roundNumber,
          letters: seq.letters,
          targetIndex: seq.targetIndex,
          startedAtMs: Date.now(),
        };
      }
      this.render();
      window.requestAnimationFrame(() => this.startSpinnerAnimation());
      return;
    }

    if (msg.type === "round_started") {
      this.spinnerState = null;
      this.draftAnswers = {};
      for (const cat of this.room.config.categories) {
        this.draftAnswers[cat] = "";
      }
      this.activeRoundRendered = this.room.currentRoundNumber;
      this.render();
      this.focusFirstCategoryInput();
      return;
    }

    if (msg.type === "round_locking") {
      this.socket.sendIfConnected({
        type: "update_answers",
        answers: this.draftAnswers,
      });
      this.render();
      return;
    }

    if (msg.type === "game_finished") {
      this.spinnerState = null;
      this.recordFinishedMatch(this.room);
      this.render();
      return;
    }

    // Si seguimos jugando en la misma ronda, actualizar solo puntajes sin perder foco
    if (
      this.room.phase === "playing" &&
      prevPhase === "playing" &&
      this.room.currentRoundNumber === prevRoundNum &&
      this.activeRoundRendered === this.room.currentRoundNumber
    ) {
      const mini = this.root.querySelector<HTMLElement>("[data-mini-scores]");
      if (mini && this.myId) {
        mini.innerHTML = renderMiniScores(this.room, this.myId);
      }
      return;
    }

    this.render();
  }

  private recordFinishedMatch(room: RoomState): void {
    if (!this.myId) return;
    const letters = room.rounds.map((r) => r.letter);
    const matchKey = `${room.code}-${letters.join("")}-${room.rounds.length}`;
    if (this.lastRecordedMatchKey === matchKey) return;
    this.lastRecordedMatchKey = matchKey;

    const rankIdx = room.players.findIndex((p) => p.id === this.myId);
    const me = room.players[rankIdx];
    if (!me) return;

    const item: MatchHistoryItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      playedAt: new Date().toISOString(),
      mode: room.mode,
      roomCode: room.code,
      playerName: me.name,
      score: me.score,
      rank: rankIdx + 1,
      totalPlayers: room.players.length,
      roundsPlayed: room.rounds.length,
      letters,
    };
    this.history = appendHistory(item);
  }

  private focusFirstCategoryInput(): void {
    window.requestAnimationFrame(() => {
      const first = this.root.querySelector<HTMLInputElement>('[data-cat-index="0"]');
      first?.focus();
    });
  }

  private scheduleAnswersSync(): void {
    if (this.syncTimer) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      this.socket.sendIfConnected({
        type: "update_answers",
        answers: this.draftAnswers,
      });
    }, 180);
  }

  private updateBastaControls(): void {
    if (!this.room || this.room.phase !== "playing") return;
    const rnd = this.room.rounds[this.room.rounds.length - 1];
    if (!rnd) return;

    const missing = this.room.config.categories.filter(
      (cat) => !isValidForLetter(this.draftAnswers[cat] || "", rnd.letter),
    ).length;

    const btn = this.root.querySelector<HTMLButtonElement>("#btn-basta");
    const hint = this.root.querySelector<HTMLElement>("[data-basta-hint]");
    const canBasta = !rnd.locked && missing === 0;

    if (btn) btn.disabled = !canBasta;
    if (hint) {
      hint.innerHTML = rnd.locked
        ? "Frenando la ronda..."
        : canBasta
          ? "¡Todo completo! Ya podés apretar ¡Tutti Frutti!"
          : `Faltan ${missing} ${missing === 1 ? "columna" : "columnas"} con la letra «${escapeHtml(rnd.letter)}».`;
    }
  }

  private getEffectiveName(): string {
    const trimmed = this.prefs.playerName.trim();
    return trimmed || "Jugador";
  }

  private async sendWithConnect(payload: Record<string, unknown>): Promise<void> {
    this.busy = true;
    if (!this.room) this.render();
    try {
      await this.socket.send(payload);
    } catch (err) {
      this.busy = false;
      const message =
        err instanceof Error ? err.message : "No se pudo conectar al servidor.";
      this.showToast(message, "error");
      if (!this.room) this.render();
    }
  }

  private render(): void {
    let bodyHtml = "";
    if (!this.room || !this.myId) {
      bodyHtml = renderLobby({
        playerName: this.prefs.playerName,
        historyCount: this.history.length,
        connectionStatus: this.connectionStatus,
        serverState: this.serverState,
        warmupSlow: this.warmupSlow,
        busy: this.busy,
      });
    } else if (this.room.phase === "waiting") {
      bodyHtml = renderWaitingRoom(this.room, this.myId, this.savedSets);
    } else {
      bodyHtml = renderGameSheet(
        this.room,
        this.myId,
        this.draftAnswers,
        this.getRemainingSeconds(),
        this.spinnerState
          ? {
              letters: this.spinnerState.letters,
              targetIndex: this.spinnerState.targetIndex,
            }
          : null,
      );
    }

    let modalHtml = "";
    if (this.modal === "history") {
      modalHtml = renderHistoryModal(this.history);
    } else if (this.modal === "settings") {
      modalHtml = renderSettingsModal(this.prefs.serverUrl);
    } else if (this.modal === "public_rooms") {
      modalHtml = renderPublicRoomsModal(
        this.publicRooms,
        this.loadingPublicRooms,
      );
    }

    this.root.innerHTML = `
      <main class="notebook-sheet">
        <div class="notebook-holes" aria-hidden="true">
          <span class="notebook-hole"></span>
          <span class="notebook-hole"></span>
          <span class="notebook-hole"></span>
        </div>
        ${bodyHtml}
      </main>
      ${modalHtml}
    `;

    this.bindEvents();
    this.renderToastOnly();
  }

  private bindEvents(): void {
    // --- Inicio / Lobby ---
    this.root.querySelector("#btn-retry-warmup")?.addEventListener("click", () => {
      void this.warmUpServer();
    });

    const nameInput = this.root.querySelector<HTMLInputElement>("#player-name-input");
    nameInput?.addEventListener("input", () => {
      this.prefs.playerName = nameInput.value.slice(0, 20);
      savePreferences(this.prefs);
    });

    this.root.querySelector("#btn-browse-public")?.addEventListener("click", () => {
      this.modal = "public_rooms";
      this.loadingPublicRooms = true;
      this.render();
      void this.sendWithConnect({ type: "list_public_rooms" });
    });

    this.root.querySelector("#btn-create-public")?.addEventListener("click", () => {
      void this.sendWithConnect({
        type: "create_room",
        name: this.getEffectiveName(),
        mode: "public",
      });
    });

    this.root.querySelector("#btn-refresh-public")?.addEventListener("click", () => {
      this.loadingPublicRooms = true;
      this.render();
      void this.sendWithConnect({ type: "list_public_rooms" });
    });

    this.root.querySelector("#btn-modal-quick-match")?.addEventListener("click", () => {
      void this.sendWithConnect({
        type: "quick_match",
        name: this.getEffectiveName(),
      });
    });

    this.root.querySelector("#btn-modal-create-public")?.addEventListener("click", () => {
      void this.sendWithConnect({
        type: "create_room",
        name: this.getEffectiveName(),
        mode: "public",
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-join-public]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.joinPublic || "";
        if (!code) return;
        void this.sendWithConnect({
          type: "join_room",
          name: this.getEffectiveName(),
          code,
        });
      });
    });

    this.root.querySelector("#btn-create-private")?.addEventListener("click", () => {
      void this.sendWithConnect({
        type: "create_room",
        name: this.getEffectiveName(),
        mode: "private",
      });
    });

    const joinForm = this.root.querySelector<HTMLFormElement>("#join-code-form");
    joinForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const codeInput = this.root.querySelector<HTMLInputElement>("#room-code-input");
      const code = (codeInput?.value || "").trim().toUpperCase();
      if (!code) {
        this.showToast("Escribí el código de la sala privada.", "error");
        codeInput?.focus();
        return;
      }
      void this.sendWithConnect({
        type: "join_room",
        name: this.getEffectiveName(),
        code,
      });
    });

    this.root.querySelector("#btn-open-history")?.addEventListener("click", () => {
      this.modal = "history";
      this.render();
    });

    this.root.querySelector("#btn-open-settings")?.addEventListener("click", () => {
      this.modal = "settings";
      this.render();
    });

    // --- Sala de Espera ---
    this.root.querySelector("#btn-copy-code")?.addEventListener("click", async () => {
      if (!this.room) return;
      try {
        await navigator.clipboard.writeText(this.room.code);
        this.showToast(`Código ${this.room.code} copiado.`, "info");
      } catch {
        this.showToast(`Código de sala: ${this.room.code}`, "info");
      }
    });

    this.root.querySelector("#btn-leave-room")?.addEventListener("click", () => {
      this.socket.sendIfConnected({ type: "leave_room" });
      this.room = null;
      this.myId = null;
      this.spinnerState = null;
      this.draftAnswers = {};
      this.activeRoundRendered = 0;
      this.render();
    });

    const cfgRounds = this.root.querySelector<HTMLSelectElement>("#cfg-rounds");
    cfgRounds?.addEventListener("change", () => {
      this.socket.sendIfConnected({
        type: "update_config",
        config: { totalRounds: Number(cfgRounds.value) },
      });
    });

    const cfgSeconds = this.root.querySelector<HTMLSelectElement>("#cfg-seconds");
    cfgSeconds?.addEventListener("change", () => {
      this.socket.sendIfConnected({
        type: "update_config",
        config: { roundSeconds: Number(cfgSeconds.value) },
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-move-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.room) return;
        const idx = Number(btn.dataset.moveCat);
        const dir = Number(btn.dataset.moveDir);
        const nextCats = [...this.room.config.categories];
        const target = idx + dir;
        if (target < 0 || target >= nextCats.length) return;
        const tmp = nextCats[idx];
        nextCats[idx] = nextCats[target];
        nextCats[target] = tmp;
        this.socket.sendIfConnected({
          type: "update_config",
          config: { categories: nextCats },
        });
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-remove-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.room) return;
        const idx = Number(btn.dataset.removeCat);
        const nextCats = this.room.config.categories.filter((_, i) => i !== idx);
        this.socket.sendIfConnected({
          type: "update_config",
          config: { categories: nextCats },
        });
      });
    });

    const addCatForm = this.root.querySelector<HTMLFormElement>("#add-cat-form");
    addCatForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!this.room) return;
      if (this.room.config.categories.length >= 8) {
        this.showToast("Máximo 8 categorías por partida.", "error");
        return;
      }
      const input = this.root.querySelector<HTMLInputElement>("#new-cat-input");
      const label = (input?.value || "").trim();
      if (!label) return;
      const nextCats = [...this.room.config.categories, label];
      this.socket.sendIfConnected({
        type: "update_config",
        config: { categories: nextCats },
      });
    });

    this.root.querySelector("#btn-save-set")?.addEventListener("click", () => {
      if (!this.room) return;
      this.savedSets = saveCategorySet(this.room.config.categories);
      this.render();
      this.showToast("Set de categorías guardado en este navegador.", "info");
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-load-set]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.loadSet;
        const found = this.savedSets.find((s) => s.id === id);
        if (!found) return;
        this.socket.sendIfConnected({
          type: "update_config",
          config: { categories: found.categories.slice(0, 8) },
        });
        this.showToast(`Set «${found.name}» cargado.`, "info");
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-delete-set]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.deleteSet || "";
        this.savedSets = deleteCategorySet(id);
        this.render();
      });
    });

    this.root.querySelector("#btn-start-game")?.addEventListener("click", () => {
      this.socket.sendIfConnected({ type: "start_game" });
    });

    const addBotForm = this.root.querySelector<HTMLFormElement>("#add-bot-form");
    addBotForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const sel = this.root.querySelector<HTMLSelectElement>("#bot-difficulty-select");
      this.socket.sendIfConnected({
        type: "add_bot",
        difficulty: sel?.value || "medio",
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-remove-bot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const botId = btn.dataset.removeBot || "";
        if (!botId) return;
        this.socket.sendIfConnected({ type: "remove_bot", botId });
      });
    });

    // --- Hoja de Juego (Inputs activos) ---
    const inputs = Array.from(
      this.root.querySelectorAll<HTMLInputElement>("[data-cat-input]"),
    );
    inputs.forEach((input, idx) => {
      input.addEventListener("input", () => {
        if (!this.room) return;
        const cat = input.dataset.catInput || "";
        const val = input.value;
        this.draftAnswers[cat] = val;

        const rnd = this.room.rounds[this.room.rounds.length - 1];
        if (rnd) {
          const hasVal = val.trim().length > 0;
          const valid = hasVal && isValidForLetter(val, rnd.letter);
          input.classList.toggle("valid", hasVal && valid);
          input.classList.toggle("wrong", hasVal && !valid);
        }

        this.updateBastaControls();
        this.scheduleAnswersSync();
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const next = inputs[idx + 1];
          if (next) {
            next.focus();
          } else {
            const bastaBtn = this.root.querySelector<HTMLButtonElement>("#btn-basta");
            if (bastaBtn && !bastaBtn.disabled) {
              bastaBtn.click();
            }
          }
        }
      });
    });

    this.root.querySelector("#btn-basta")?.addEventListener("click", () => {
      this.socket.sendIfConnected({
        type: "call_basta",
        answers: this.draftAnswers,
      });
    });

    // --- Sala de Debate (Votación 0/5/10 por categoría) ---
    this.root.querySelectorAll<HTMLButtonElement>("[data-vote-pts]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.socket.sendIfConnected({
          type: "vote_score",
          targetPlayerId: btn.dataset.votePlayer || "",
          category: btn.dataset.voteCat || "",
          points: Number(btn.dataset.votePts),
        });
      });
    });

    this.root.querySelector("#btn-advance-review")?.addEventListener("click", () => {
      this.socket.sendIfConnected({ type: "advance_review" });
    });

    this.root.querySelector("#btn-continue-round")?.addEventListener("click", () => {
      this.socket.sendIfConnected({ type: "continue_round" });
    });

    // --- Fin de partida ---
    this.root.querySelector("#btn-play-again")?.addEventListener("click", () => {
      this.socket.sendIfConnected({ type: "start_game" });
    });

    this.root.querySelector("#btn-back-lobby")?.addEventListener("click", () => {
      this.socket.sendIfConnected({ type: "back_to_lobby" });
    });

    // --- Modales ---
    this.root.querySelector("[data-close-modal]")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) {
        this.modal = "none";
        this.render();
      }
    });

    this.root.querySelector("[data-close-modal-btn]")?.addEventListener("click", () => {
      this.modal = "none";
      this.render();
    });

    this.root.querySelector("#btn-clear-history")?.addEventListener("click", () => {
      clearHistory();
      this.history = [];
      this.render();
      this.showToast("Historial borrado.", "info");
    });

    const settingsForm = this.root.querySelector<HTMLFormElement>("#settings-form");
    settingsForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = this.root.querySelector<HTMLInputElement>("#server-url-input");
      const url = (input?.value || "").trim();
      if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
        this.showToast("La dirección debe empezar con ws:// o wss://", "error");
        return;
      }
      this.prefs.serverUrl = url;
      savePreferences(this.prefs);
      this.socket.setUrl(url);
      this.modal = "none";
      this.render();
      this.showToast("Servidor actualizado.", "info");
      void this.warmUpServer();
    });

    this.root.querySelector("#btn-reset-server")?.addEventListener("click", () => {
      const def = getDefaultServerUrl();
      this.prefs.serverUrl = def;
      savePreferences(this.prefs);
      this.socket.setUrl(def);
      this.modal = "none";
      this.render();
      this.showToast("Dirección restaurada.", "info");
      void this.warmUpServer();
    });
  }
}

const appRoot = document.querySelector<HTMLElement>("#app");
if (appRoot) {
  new TuttiFruttiApp(appRoot);
}
