import type { Cell } from "./core";
import * as defaultStore from "./storage";
import { decodeCells, encode } from "./wire";

export type SyncStatus = "connecting" | "synced" | "saving" | "offline" | "revoked" | "error";

export interface SyncSocket {
  readonly readyState: number;
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  send(data: string): void;
  close(code?: number): void;
}

export interface SyncStore {
  subscribe(fn: () => void): () => void;
  load(id: string): Promise<defaultStore.LocalList | undefined>;
  receive(id: string, cells: Cell[]): Promise<defaultStore.LocalList>;
  updateAccess(
    id: string,
    patch: Partial<Pick<defaultStore.LocalList, "editToken" | "ownerToken" | "pendingCreate" | "revoked">>,
  ): Promise<defaultStore.LocalList>;
}

export interface SyncResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface SyncDeps {
  store: SyncStore;
  isOnline: () => boolean;
  onNetworkChange: (fn: () => void) => () => void;
  fetch: (input: string, init?: RequestInit) => Promise<SyncResponse>;
  openSocket: (url: string, protocols: string[]) => SyncSocket;
  baseUrl: () => string;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout> | undefined) => void;
  wsOpenState: number;
  wsConnectingState: number;
}

function defaultDeps(): SyncDeps {
  return {
    store: defaultStore,
    isOnline: () => navigator.onLine,
    onNetworkChange: (fn) => {
      window.addEventListener("online", fn);
      window.addEventListener("offline", fn);
      return () => {
        window.removeEventListener("online", fn);
        window.removeEventListener("offline", fn);
      };
    },
    fetch: (input, init) => fetch(input, init),
    openSocket: (url, protocols) => new WebSocket(url, protocols) as unknown as SyncSocket,
    baseUrl: () => location.href,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    wsOpenState: typeof WebSocket !== "undefined" ? WebSocket.OPEN : 1,
    wsConnectingState: typeof WebSocket !== "undefined" ? WebSocket.CONNECTING : 0,
  };
}

export class Sync {
  private ws?: SyncSocket;
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;
  private unsubscribe?: () => void;
  private unlistenNetwork?: () => void;
  private ready = false;
  private processing = Promise.resolve();
  private attempts = 0;
  private connecting = false;
  private readonly deps: SyncDeps;

  private onNetwork = () => {
    if (this.deps.isOnline()) {
      void this.connect();
    } else {
      this.ready = false;
      this.ws?.close();
      this.status("offline");
    }
  };

  constructor(
    private id: string,
    private callback: (status: SyncStatus, message?: string) => void,
    deps?: Partial<SyncDeps>,
  ) {
    this.deps = { ...defaultDeps(), ...deps };
  }

  private status(state: SyncStatus, message?: string) {
    if (!this.stopped) this.callback(state, message);
  }

  start() {
    this.unsubscribe = this.deps.store.subscribe(() => {
      void this.send();
    });
    this.unlistenNetwork = this.deps.onNetworkChange(this.onNetwork);
    void this.connect();
  }

  stop() {
    this.stopped = true;
    this.deps.clearTimeout(this.retry);
    this.unsubscribe?.();
    this.unlistenNetwork?.();
    this.ws?.close();
  }

  /** Wait for any in-flight socket message processing to settle (useful in async tests/MBT). */
  async flush(): Promise<void> {
    await this.processing;
  }

  private async connect() {
    if (
      this.stopped ||
      this.connecting ||
      this.ws?.readyState === this.deps.wsOpenState ||
      this.ws?.readyState === this.deps.wsConnectingState
    ) {
      return;
    }
    this.deps.clearTimeout(this.retry);
    if (!this.deps.isOnline()) {
      this.status("offline");
      return;
    }
    this.status("connecting");
    this.connecting = true;
    try {
      let list = await this.deps.store.load(this.id);
      if (!list || this.stopped) return;
      if (list.revoked) {
        this.status("revoked");
        return;
      }
      if (list.pendingCreate) {
        const response = await this.deps.fetch("/api/lists/" + this.id, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + list.ownerToken },
          body: encode({ cells: list.cells, editToken: list.editToken }),
        });
        if (!response.ok) throw new Error(((await response.json()) as { error: string }).error);
        list = await this.deps.store.updateAccess(this.id, { pendingCreate: false });
      }
      if (this.stopped) return;
      const snapshot = await this.deps.fetch("/api/lists/" + this.id, {
        headers: { Authorization: "Bearer " + (list.ownerToken || list.editToken) },
      });
      if (snapshot.status === 401 || snapshot.status === 403 || snapshot.status === 404) {
        await this.deps.store.updateAccess(this.id, { revoked: true });
        this.status("revoked");
        return;
      }
      if (!snapshot.ok) throw new Error("The shared list is temporarily unavailable.");
      const body = (await snapshot.json()) as { cells: unknown };
      await this.deps.store.receive(this.id, decodeCells(body.cells));
      if (this.stopped) return;
      const url = new URL("/api/lists/" + this.id + "/socket", this.deps.baseUrl());
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const ws = this.deps.openSocket(url.toString(), [
        "folio-v1",
        "auth." + (list.ownerToken || list.editToken),
      ]);
      this.ws = ws;
      this.ready = false;
      ws.onopen = () => ws.send(encode({ type: "hello" }));
      ws.onmessage = (event) => {
        this.processing = this.processing
          .then(async () => {
            if (this.stopped) return;
            const msg = JSON.parse(event.data);
            if (msg.type === "revoked") {
              await this.deps.store.updateAccess(this.id, { revoked: true });
              this.status("revoked");
              return;
            }
            if (msg.type === "error") {
              this.status("error", msg.message);
              return;
            }
            if (msg.type === "state") {
              const current = await this.deps.store.receive(this.id, decodeCells(msg.cells));
              this.ready = true;
              this.attempts = 0;
              this.status(current.dirty ? "saving" : "synced");
              if (current.dirty) await this.send();
            }
          })
          .catch((error) => this.status("error", String(error.message || error)));
      };
      ws.onclose = (event) => {
        this.ready = false;
        if (this.ws === ws) this.ws = undefined;
        if (this.stopped) return;
        if (event.code === 4003) {
          this.status("revoked");
          void this.deps.store.updateAccess(this.id, { revoked: true });
          return;
        }
        this.status("offline");
        this.schedule();
      };
      ws.onerror = () => {
        this.status("offline");
      };
    } catch (error) {
      this.status("error", error instanceof Error ? error.message : "Sync unavailable.");
      this.schedule();
    } finally {
      this.connecting = false;
    }
  }

  private schedule() {
    if (!this.stopped) {
      this.retry = this.deps.setTimeout(() => void this.connect(), Math.min(1000 * 2 ** this.attempts++, 30000));
    }
  }

  private async send() {
    if (!this.ready || this.ws?.readyState !== this.deps.wsOpenState || this.stopped) return;
    const list = await this.deps.store.load(this.id);
    if (!this.ready || this.ws?.readyState !== this.deps.wsOpenState || this.stopped) return;
    if (list?.dirty && !list.revoked) {
      this.status("saving");
      this.ws.send(encode({ type: "sync", cells: list.cells }));
    }
  }
}
