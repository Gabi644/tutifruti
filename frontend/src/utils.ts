export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatPlayerTagHtml(
  name: string,
  tag?: string,
  isBot?: boolean,
  botDifficulty?: string | null,
): string {
  const tagHtml = tag ? ` <span class="player-tag">#${escapeHtml(tag)}</span>` : "";
  let botHtml = "";
  if (isBot) {
    const label =
      botDifficulty === "facil"
        ? "Fácil"
        : botDifficulty === "dificil"
          ? "Difícil"
          : "Medio";
    botHtml = ` <span class="bot-badge">BOT · ${label}</span>`;
  }
  return `${escapeHtml(name)}${tagHtml}${botHtml}`;
}

export function normalizeWord(text: string): string {
  const cleaned = text.trim().replace(/\s+/g, " ").toLowerCase();
  if (!cleaned) return "";
  let out = "";
  for (const ch of cleaned) {
    if (ch === "ñ") {
      out += "ñ";
    } else {
      out += ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }
  }
  return out.trim();
}

export function isValidForLetter(raw: string, letter: string): boolean {
  const norm = normalizeWord(raw);
  const target = normalizeWord(letter);
  if (norm.length < 2 || !target) return false;
  return norm.startsWith(target) && /[a-zñ]/.test(norm);
}

export function formatSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
