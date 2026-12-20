import type { ServerMessage } from "./types";

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

export class GameSocket {
  private ws: WebSocket | null = null;
  private url: string;
  private onMessage: (msg: ServerMessage) => void;
  private onStatus: (status: ConnectionStatus) => void;
  private pendingQueue: Record<string, unknown>[] = [];
  private manualClose = false;

  constructor(
    url: string,
    onMessage: (msg: ServerMessage) => void,
    onStatus: (status: ConnectionStatus) => void,
  ) {
    this.url = url;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
  }

  get status(): ConnectionStatus {
    if (!this.ws) return "disconnected";
    if (this.ws.readyState === WebSocket.OPEN) return "connected";
    if (this.ws.readyState === WebSocket.CONNECTING) return "connecting";
    return "disconnected";
  }

  setUrl(url: string): void {
    if (this.url === url) return;
    this.url = url;
    this.disconnect();
  }

  connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve, reject) => {
        const current = this.ws!;
        current.addEventListener("open", () => resolve(), { once: true });
        current.addEventListener(
          "error",
          () => reject(new Error("No se pudo conectar al servidor.")),
          { once: true },
        );
      });
    }

    this.manualClose = false;
    this.onStatus("connecting");

    return new Promise((resolve, reject) => {
      let settled = false;
      let opened = false;
      try {
        const ws = new WebSocket(this.url);
        this.ws = ws;

        ws.addEventListener("open", () => {
          settled = true;
          opened = true;
          this.onStatus("connected");
          while (this.pendingQueue.length > 0) {
            const payload = this.pendingQueue.shift();
            if (payload) ws.send(JSON.stringify(payload));
          }
          resolve();
        });

        ws.addEventListener("message", (event) => {
          try {
            const parsed = JSON.parse(String(event.data)) as ServerMessage;
            this.onMessage(parsed);
          } catch {
            // Ignorar mensajes malformados
          }
        });

        ws.addEventListener("close", () => {
          if (this.ws === ws) {
            this.ws = null;
          }
          this.onStatus("disconnected");
          if (!settled) {
            settled = true;
            reject(
              new Error(
                "No se pudo conectar al servidor. Verificá que el backend esté corriendo.",
              ),
            );
          } else if (opened && !this.manualClose) {
            this.onMessage({
              type: "error",
              message: "Se perdió la conexión con el servidor.",
            });
          }
        });

        ws.addEventListener("error", () => {
          if (!settled) {
            settled = true;
            this.onStatus("disconnected");
            reject(
              new Error(
                "No se pudo conectar al servidor. Verificá la dirección o si el backend está activo.",
              ),
            );
          }
        });
      } catch {
        this.onStatus("disconnected");
        reject(new Error("Dirección de servidor inválida."));
      }
    });
  }

  async send(payload: Record<string, unknown>): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return;
    }
    this.pendingQueue.push(payload);
    await this.connect();
  }

  sendIfConnected(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  disconnect(): void {
    this.manualClose = true;
    this.pendingQueue = [];
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignorar
      }
      this.ws = null;
    }
    this.onStatus("disconnected");
  }
}
