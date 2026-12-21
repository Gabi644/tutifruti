import type { RoomState, RoundSummary } from "../types";
import { escapeHtml, formatPlayerTagHtml, formatSeconds, isValidForLetter } from "../utils";

const FULL_ALPHABET = [
  "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M",
  "N", "Ñ", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
];

export function renderMiniScores(room: RoomState, myId: string): string {
  return room.players
    .map(
      (p) => `
      <span class="score-pill ${p.id === myId ? "me" : ""} ${!p.connected ? "offline" : ""}">
        ${formatPlayerTagHtml(p.name, p.tag, p.isBot, p.botDifficulty)}: <strong>${p.score}</strong>
      </span>
    `,
    )
    .join("");
}

function renderCompletedRow(
  rnd: RoundSummary,
  categories: string[],
  myId: string,
  revealedCount: number,
  showTotal: boolean,
  ownDraft?: Record<string, string>,
): string {
  const myEvals = rnd.evaluations?.[myId] || {};
  const myFallback = rnd.myAnswers || ownDraft || {};
  const cells = categories
    .map((cat, idx) => {
      if (idx >= revealedCount) {
        const ownWord = (myFallback[cat] || "").trim();
        if (!ownWord) {
          return `
            <td>
              <div class="past-cell">
                <span class="past-word empty">—</span>
                <span class="pts-tag empty"></span>
              </div>
            </td>
          `;
        }
        const escapedOwn = escapeHtml(ownWord);
        return `
          <td>
            <div class="past-cell" data-tooltip="${escapedOwn}" title="${escapedOwn}">
              <span class="past-word">${escapedOwn}</span>
              <span class="pts-tag empty"></span>
            </div>
          </td>
        `;
      }
      const ev = myEvals[cat];
      if (!ev || ev.status === "empty") {
        return `
          <td>
            <div class="past-cell">
              <span class="past-word empty">—</span>
              <span class="pts-tag empty">0</span>
            </div>
          </td>
        `;
      }
      const cls = ev.status === "invalid" ? "invalid" : "";
      const ptsText = ev.points > 0 ? `+${ev.points}` : "0";
      const escapedRaw = escapeHtml(ev.raw);
      return `
        <td>
          <div class="past-cell" data-tooltip="${escapedRaw}" title="${escapedRaw}">
            <span class="past-word ${cls}">${escapedRaw}</span>
            <span class="pts-tag ${ev.status}">${ptsText}</span>
          </div>
        </td>
      `;
    })
    .join("");

  const rowScore = showTotal ? String(rnd.roundScores?.[myId] ?? 0) : "...";

  return `
    <tr>
      <td class="col-letter">${escapeHtml(rnd.letter)}</td>
      ${cells}
      <td class="col-points ${showTotal ? "" : "muted"}">${rowScore}</td>
    </tr>
  `;
}

function renderActiveRow(
  rnd: RoundSummary,
  categories: string[],
  draftAnswers: Record<string, string>,
): string {
  const cells = categories
    .map((cat, idx) => {
      const val = draftAnswers[cat] ?? "";
      const hasVal = val.trim().length > 0;
      const valid = hasVal && isValidForLetter(val, rnd.letter);
      const stateCls = hasVal ? (valid ? "valid" : "wrong") : "";

      return `
        <td>
          <input
            type="text"
            class="cell-input ${stateCls}"
            data-cat-input="${escapeHtml(cat)}"
            data-cat-index="${idx}"
            value="${escapeHtml(val)}"
            placeholder="${escapeHtml(rnd.letter)}..."
            maxlength="60"
            autocomplete="off"
            spellcheck="false"
            ${rnd.locked ? "disabled" : ""}
          />
        </td>
      `;
    })
    .join("");

  return `
    <tr class="sheet-row-active">
      <td class="col-letter">${escapeHtml(rnd.letter)}</td>
      ${cells}
      <td class="col-points muted">...</td>
    </tr>
  `;
}

export function buildSpinnerSequence(
  targetLetter: string,
  _playableLetters: string[],
): { letters: string[]; targetIndex: number } {
  // Mostrar siempre el abecedario completo ordenado en la ruleta visual
  const pool = FULL_ALPHABET;
  const foundIdx = pool.indexOf(targetLetter.toUpperCase());
  const idxInPool = foundIdx >= 0 ? foundIdx : 0;

  const seq: string[] = [];
  // Una vuelta completa del abecedario + recorrido ordenado hasta la letra elegida
  seq.push(...pool);
  for (let i = 0; i < idxInPool; i++) {
    seq.push(pool[i]);
  }
  const targetIndex = seq.length;
  seq.push(pool[idxInPool]);
  // Relleno derecho siguiendo el orden alfabético
  for (let i = 1; i <= 5; i++) {
    seq.push(pool[(idxInPool + i) % pool.length]);
  }
  return { letters: seq, targetIndex };
}

function renderSpinnerStage(
  room: RoomState,
  spinnerLetters: string[],
  targetIndex: number,
): string {
  const trackHtml = spinnerLetters
    .map(
      (letter, idx) =>
        `<div class="spinner-letter ${idx === targetIndex ? "target" : ""}">${escapeHtml(letter)}</div>`,
    )
    .join("");

  return `
    <section class="pencil-box spinner-stage">
      <div style="font-family: var(--font-title); font-size: 2rem; font-weight: 700;">
        Fila ${room.currentRoundNumber} de ${room.config.totalRounds} — Sorteando la letra...
      </div>

      <div class="spinner-window" data-spinner-window>
        <div class="spinner-pointer"></div>
        <div class="spinner-track" data-spinner-track>
          ${trackHtml}
        </div>
      </div>

      <div class="muted" style="font-size: 1.05rem;">
        ¡Prepará el lápiz! En cuanto frena arranca la ronda.
      </div>
    </section>
  `;
}

function renderDebatePanel(
  room: RoomState,
  rnd: RoundSummary,
  myId: string,
): string {
  const me = room.players.find((p) => p.id === myId);
  const categories = room.config.categories;
  const catIdx = Math.min(Math.max(0, rnd.reviewCategoryIndex), categories.length - 1);
  const activeCat = categories[catIdx];

  const stopper = rnd.stoppedBy ? room.players.find((p) => p.id === rnd.stoppedBy) : null;
  const stopperIsHumanOnline = Boolean(stopper && stopper.connected && !stopper.isBot);
  const canAdvance =
    myId === rnd.stoppedBy || (!stopperIsHumanOnline && Boolean(me?.isHost));
  const hasBots = room.players.some((p) => p.isBot);

  const stopNote = rnd.stoppedByName
    ? `¡${escapeHtml(rnd.stoppedByName)} frenó con ¡Tutti Frutti!!`
    : "Se terminó el tiempo de la ronda.";

  const rowsHtml = room.players
    .map((player) => {
      const ev = rnd.evaluations?.[player.id]?.[activeCat];
      if (!ev || !ev.raw) {
        return `
          <div class="debate-row">
            <div class="debate-answer">
              <span class="debate-player-name">${formatPlayerTagHtml(player.name, player.tag, player.isBot, player.botDifficulty)}</span>
              <span class="debate-word empty">— sin respuesta —</span>
            </div>
            <div class="effective-pts empty">0 pts</div>
          </div>
        `;
      }

      const myVote = ev.scoreVotes?.[myId];
      const wordCls = ev.status === "invalid" ? "debate-word invalid" : "debate-word";
      const voteButtons = [0, 5, 10]
        .map((pts) => {
          const count = ev.voteCounts?.[String(pts)] ?? 0;
          const selected = myVote === pts;
          return `
            <button
              type="button"
              class="vote-btn pts-${pts} ${selected ? "selected" : ""}"
              data-vote-player="${escapeHtml(player.id)}"
              data-vote-cat="${escapeHtml(activeCat)}"
              data-vote-pts="${pts}"
              title="Votar ${pts} puntos"
            >
              <span>${pts}</span>
              ${count > 0 ? `<span class="vote-count">(${count})</span>` : ""}
            </button>
          `;
        })
        .join("");

      const totalVotes = Object.keys(ev.scoreVotes || {}).length;
      const ptsLabel = `${ev.points} pts`;

      return `
        <div class="debate-row">
          <div class="debate-answer">
            <span class="debate-player-name">
              ${formatPlayerTagHtml(player.name, player.tag, player.isBot, player.botDifficulty)}
              ${totalVotes === 0 ? `<span class="muted"> · sugerido: ${ev.autoPoints}</span>` : ""}
            </span>
            <span class="${wordCls}">${escapeHtml(ev.raw)}</span>
          </div>

          <div class="vote-controls">
            <div class="vote-group">${voteButtons}</div>
            <div class="effective-pts ${ev.status}">${ptsLabel}</div>
          </div>
        </div>
      `;
    })
    .join("");

  const isLastCategory = catIdx >= categories.length - 1;
  const advanceLabel = isLastCategory
    ? "Ver resumen de puntos →"
    : "Siguiente categoría →";

  const waiterName = stopperIsHumanOnline
    ? rnd.stoppedByName || "quien cantó ¡Tutti Frutti!"
    : "el anfitrión";

  return `
    <section class="pencil-box review-panel">
      <div class="debate-header">
        <div>
          <h3 style="font-family: var(--font-title); font-size: 1.85rem; margin: 0;">
            Debate ${catIdx + 1}/${categories.length}:
            <span class="debate-cat-pill">${escapeHtml(activeCat)}</span>
          </h3>
          <div class="muted" style="margin-top: 4px;">
            ${stopNote} Letra «${escapeHtml(rnd.letter)}» · Votá 0, 5 o 10 puntos para cada respuesta.${hasBots ? " Los bots no votan." : ""}
          </div>
        </div>
      </div>

      <div class="debate-list">
        ${rowsHtml}
      </div>

      <div class="debate-footer">
        <span class="muted" style="font-size: 0.96rem;">
          ${
            canAdvance
              ? "Cuando estén todos de acuerdo con el puntaje, avanzá."
              : `Esperando a ${escapeHtml(waiterName)} para pasar a la siguiente categoría...`
          }
        </span>
        ${
          canAdvance
            ? `<button id="btn-advance-review" type="button" class="pencil-btn pencil-btn-primary">
                ${advanceLabel}
              </button>`
            : ""
        }
      </div>
    </section>
  `;
}

function renderRoundSummaryPanel(
  room: RoomState,
  rnd: RoundSummary,
  myId: string,
): string {
  const me = room.players.find((p) => p.id === myId);
  const canContinue = Boolean(me?.isHost) || myId === rnd.stoppedBy;
  const isLastRound = room.currentRoundNumber >= room.config.totalRounds;
  const continueLabel = isLastRound ? "Ver podio final →" : "Siguiente letra →";

  const rowsHtml = room.players
    .map((p, idx) => {
      const roundPts = rnd.roundScores?.[p.id] ?? 0;
      return `
      <li class="podium-item ${idx === 0 ? "winner" : ""}">
        <span>
          #${idx + 1} — ${formatPlayerTagHtml(p.name, p.tag, p.isBot, p.botDifficulty)} ${p.id === myId ? '<span class="muted">(vos)</span>' : ""}
        </span>
        <span style="display: inline-flex; align-items: baseline; gap: 10px;">
          <span class="pts-tag ${roundPts > 0 ? "unique" : "empty"}">+${roundPts} en esta ronda</span>
          <strong style="font-family: var(--font-title); font-size: 1.6rem;">${p.score} pts</strong>
        </span>
      </li>
    `;
    })
    .join("");

  return `
    <section class="pencil-box review-panel">
      <div class="review-header">
        <div>
          <h3>Resumen de la ronda — Letra «${escapeHtml(rnd.letter)}»</h3>
          <div class="muted">
            Ronda ${room.currentRoundNumber} de ${room.config.totalRounds} confirmada. Así van los puntajes totales:
          </div>
        </div>
      </div>

      <ol class="podium-list">
        ${rowsHtml}
      </ol>

      <div class="debate-footer">
        <span class="muted" style="font-size: 0.96rem;">
          ${
            canContinue
              ? isLastRound
                ? "Última ronda completada. Pasá al podio final cuando quieran."
                : "Cuando estén listos, girá la ruleta para la siguiente letra."
              : "Esperando al anfitrión o a quien cantó ¡Tutti Frutti! para continuar..."
          }
        </span>
        ${
          canContinue
            ? `<button id="btn-continue-round" type="button" class="pencil-btn pencil-btn-accent">
                ${continueLabel}
              </button>`
            : ""
        }
      </div>
    </section>
  `;
}

function renderFinishedPanel(room: RoomState, myId: string): string {
  const me = room.players.find((p) => p.id === myId);
  const isHost = Boolean(me?.isHost);

  const podiumHtml = room.players
    .map(
      (p, idx) => `
      <li class="podium-item ${idx === 0 ? "winner" : ""}">
        <span>
          #${idx + 1} — ${formatPlayerTagHtml(p.name, p.tag, p.isBot, p.botDifficulty)} ${p.id === myId ? '<span class="muted">(vos)</span>' : ""}
        </span>
        <span style="font-family: var(--font-title); font-size: 1.6rem;">${p.score} pts</span>
      </li>
    `,
    )
    .join("");

  return `
    <section class="pencil-box review-panel">
      <div class="review-header">
        <div>
          <h3>¡Hoja terminada!</h3>
          <div class="muted">El resultado se guardó automáticamente en tu historial del navegador.</div>
        </div>
      </div>

      <ol class="podium-list">
        ${podiumHtml}
      </ol>

      <div style="display: flex; flex-wrap: wrap; gap: 12px; justify-content: center;">
        ${
          isHost
            ? `
          <button id="btn-play-again" type="button" class="pencil-btn pencil-btn-accent">
            Jugar otra hoja
          </button>
          <button id="btn-back-lobby" type="button" class="pencil-btn">
            Cambiar reglas
          </button>
        `
            : `<span class="muted">Esperando al anfitrión para jugar otra hoja...</span>`
        }
        <button id="btn-leave-room" type="button" class="pencil-btn pencil-btn-ghost">
          Volver al inicio
        </button>
      </div>
    </section>
  `;
}

export function renderGameSheet(
  room: RoomState,
  myId: string,
  draftAnswers: Record<string, string>,
  remainingSec: number,
  spinnerState: { letters: string[]; targetIndex: number } | null,
): string {
  const categories = room.config.categories;
  const currentRound = room.rounds[room.rounds.length - 1];
  const isSpinning = room.phase === "spinning" && Boolean(currentRound);
  const isPlaying = room.phase === "playing" && Boolean(currentRound);
  const hasTimer = isPlaying && currentRound.endsAt !== null;

  const headerCells = categories.map((c) => `<th>${escapeHtml(c)}</th>`).join("");

  const rowsHtml = room.rounds
    .map((rnd, idx) => {
      const isLast = idx === room.rounds.length - 1;
      if (isLast && isSpinning) {
        return "";
      }
      if (isLast && isPlaying) {
        return renderActiveRow(rnd, categories, draftAnswers);
      }
      if (isLast && room.phase === "review") {
        // Mostrar siempre las respuestas propias; los puntos aparecen recién al confirmar cada categoría
        return renderCompletedRow(
          rnd,
          categories,
          myId,
          rnd.reviewCategoryIndex,
          false,
          draftAnswers,
        );
      }
      return renderCompletedRow(rnd, categories, myId, categories.length, true);
    })
    .join("");

  const missingCount = isPlaying
    ? categories.filter((cat) => !isValidForLetter(draftAnswers[cat] || "", currentRound.letter))
        .length
    : 0;

  const canBasta = isPlaying && !currentRound.locked && missingCount === 0;

  return `
    <div>
      <header class="game-topbar">
        <div class="round-indicator">
          <div class="letter-circle">${escapeHtml(isSpinning ? "?" : currentRound?.letter || "?")}</div>
          <div>
            <div style="font-family: var(--font-title); font-size: 1.55rem; font-weight: 700; line-height: 1.1;">
              Fila ${room.currentRoundNumber} de ${room.config.totalRounds}
            </div>
            <div class="muted" style="font-size: 0.92rem;">
              Sala ${escapeHtml(room.code)} · ${room.mode === "private" ? "Privada" : "Online"}
            </div>
          </div>
        </div>

        <div class="mini-scores" data-mini-scores>
          ${renderMiniScores(room, myId)}
        </div>

        <div style="display: flex; align-items: center; gap: 10px;">
          ${
            hasTimer
              ? `<span class="timer-badge ${remainingSec <= 15 ? "urgent" : ""}" data-timer>${formatSeconds(remainingSec)}</span>`
              : isPlaying
                ? `<span class="no-timer-badge">Sin tiempo</span>`
                : ""
          }
          <button id="btn-leave-room" class="pencil-btn pencil-btn-ghost" type="button">
            Salir
          </button>
        </div>
      </header>

      ${
        isSpinning && spinnerState
          ? renderSpinnerStage(room, spinnerState.letters, spinnerState.targetIndex)
          : ""
      }

      ${
        room.rounds.length > (isSpinning ? 1 : 0)
          ? `
        <div class="sheet-table-wrap">
          <table class="sheet-table">
            <thead>
              <tr>
                <th class="col-letter">Letra</th>
                ${headerCells}
                <th class="col-points">Pts</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      `
          : ""
      }

      ${
        isPlaying
          ? `
        <div class="play-actions">
          <span class="play-hint" data-basta-hint>
            ${
              currentRound.locked
                ? "Frenando la ronda..."
                : canBasta
                  ? "¡Todo completo! Ya podés apretar ¡Tutti Frutti!"
                  : `Faltan ${missingCount} ${missingCount === 1 ? "columna" : "columnas"} con la letra «${escapeHtml(currentRound.letter)}».`
            }
          </span>
          <button
            id="btn-basta"
            type="button"
            class="pencil-btn pencil-btn-accent"
            ${canBasta ? "" : "disabled"}
          >
            ¡Tutti Frutti!
          </button>
        </div>
      `
          : ""
      }

      ${
        room.phase === "review" && currentRound
          ? renderDebatePanel(room, currentRound, myId)
          : ""
      }

      ${
        room.phase === "round_summary" && currentRound
          ? renderRoundSummaryPanel(room, currentRound, myId)
          : ""
      }

      ${room.phase === "finished" ? renderFinishedPanel(room, myId) : ""}
    </div>
  `;
}
