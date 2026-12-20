import type { CategorySetItem, MatchHistoryItem, UserPreferences } from "./types";

const PREFS_KEY = "tutifruti_prefs_v1";
const HISTORY_KEY = "tutifruti_history_v1";
const CATEGORY_SETS_KEY = "tutifruti_category_sets_v1";
const MAX_HISTORY_ITEMS = 30;
const MAX_CATEGORY_SETS = 12;

export function getDefaultServerUrl(): string {
  const envUrl =
    typeof import.meta !== "undefined" && import.meta.env?.VITE_WS_URL
      ? String(import.meta.env.VITE_WS_URL).trim()
      : "";
  if (envUrl) {
    return envUrl;
  }

  if (typeof window !== "undefined" && window.location.protocol.startsWith("http")) {
    const host = window.location.hostname || "localhost";
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    // En desarrollo local (Vite en 5100) apuntar por defecto al backend en 8500
    if (host === "localhost" || host === "127.0.0.1") {
      return `ws://${host}:8500/ws`;
    }
    return `${proto}//${window.location.host}/ws`;
  }
  return "ws://localhost:8500/ws";
}

export function getHealthUrl(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = u.pathname.replace(/\/ws\/?$/, "") + "/api/health";
    u.search = "";
    u.hash = "";
    return u.toString();
  } catch {
    return "http://localhost:8500/api/health";
  }
}

export function loadPreferences(): UserPreferences {
  const defaultUrl = getDefaultServerUrl();
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      const rawUrl = typeof parsed.serverUrl === "string" ? parsed.serverUrl.trim() : "";
      const isLegacyPort8000 =
        rawUrl === "ws://localhost:8000/ws" || rawUrl === "ws://127.0.0.1:8000/ws";
      const serverUrl = !rawUrl || isLegacyPort8000 ? defaultUrl : rawUrl;
      const prefs: UserPreferences = {
        playerName: typeof parsed.playerName === "string" ? parsed.playerName : "",
        serverUrl,
      };
      if (isLegacyPort8000) {
        savePreferences(prefs);
      }
      return prefs;
    }
  } catch {
    // Ignorar errores de almacenamiento privado
  }
  return {
    playerName: "",
    serverUrl: defaultUrl,
  };
}

export function savePreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignorar si localStorage no está disponible
  }
}

export function loadHistory(): MatchHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MatchHistoryItem[]) : [];
  } catch {
    return [];
  }
}

export function appendHistory(item: MatchHistoryItem): MatchHistoryItem[] {
  const current = loadHistory();
  const next = [item, ...current].slice(0, MAX_HISTORY_ITEMS);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignorar si localStorage no está disponible
  }
  return next;
}

export function clearHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignorar
  }
}

function categorySetSignature(categories: string[]): string {
  return categories.map((c) => c.trim().toLowerCase()).join("|");
}

export function loadCategorySets(): CategorySetItem[] {
  try {
    const raw = localStorage.getItem(CATEGORY_SETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CategorySetItem[]) : [];
  } catch {
    return [];
  }
}

export function saveCategorySet(categories: string[], customName?: string): CategorySetItem[] {
  const clean = categories.map((c) => c.trim()).filter(Boolean).slice(0, 8);
  if (clean.length < 2) return loadCategorySets();

  const sig = categorySetSignature(clean);
  const current = loadCategorySets();
  const existing = current.find((s) => categorySetSignature(s.categories) === sig);
  const label =
    (customName || "").trim().slice(0, 28) ||
    existing?.name ||
    clean.slice(0, 3).join(", ") + (clean.length > 3 ? ` +${clean.length - 3}` : "");

  const entry: CategorySetItem = {
    id: existing?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: label,
    categories: clean,
    usedAt: new Date().toISOString(),
  };

  const next = [
    entry,
    ...current.filter((s) => categorySetSignature(s.categories) !== sig),
  ].slice(0, MAX_CATEGORY_SETS);

  try {
    localStorage.setItem(CATEGORY_SETS_KEY, JSON.stringify(next));
  } catch {
    // Ignorar si localStorage no está disponible
  }
  return next;
}

export function deleteCategorySet(id: string): CategorySetItem[] {
  const next = loadCategorySets().filter((s) => s.id !== id);
  try {
    localStorage.setItem(CATEGORY_SETS_KEY, JSON.stringify(next));
  } catch {
    // Ignorar
  }
  return next;
}
