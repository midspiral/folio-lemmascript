/**
 * Async Model-Based Testing (`lemmascript-quint/connect`) for Folio's REAL
 * browser `Sync` runtime (`src/sync.ts`) + IndexedDB storage (`src/storage.ts`).
 *
 * Drives the unmodified production `Sync` class via its injectable `SyncDeps`
 * seams (zero globalThis monkey-patching) against Quint `--mbt` ITF traces from
 * `specs/folio-sync.qnt`, asserting exact state equality across every async step.
 */

import "fake-indexeddb/auto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { changeText, type Cell } from "../src/core";
import * as store from "../src/storage";
import { Sync, type SyncDeps, type SyncResponse, type SyncSocket, type SyncStatus } from "../src/sync";
import { canonical, checkedMerge, decodeCells, encode, maxClock } from "../src/wire";

async function loadConnect() {
  for (const dir of [process.env.LEMMASCRIPT_QUINT_ROOT, ".tooling/lemmascript-quint", "../lemmascript-quint"].filter(Boolean) as string[]) {
    const local = resolve(dir, "dist/connect.js");
    if (existsSync(local)) return await import(pathToFileURL(local).href);
  }
  const pkg = "lemmascript-quint/connect";
  return await import(pkg);
}

const { runQuintMBT } = await loadConnect();

const TITLE_ID = "@title";
const ITEM_1 = "00000000000000000000000000000001:1";
const ITEM_2 = "00000000000000000000000000000001:2";
const ITEM_IDS = [TITLE_ID, ITEM_1, ITEM_2];

function initialCells(): Cell[] {
  const mk = (id: string, text: string): Cell => ({
    id,
    deleted: false,
    text,
    textClock: 1,
    textActor: 9n,
    done: false,
    doneClock: 1,
    doneActor: 9n,
  });
  return [mk(TITLE_ID, "Groceries"), mk(ITEM_1, "Apples"), mk(ITEM_2, "Coffee")];
}

function epochToken(epoch: number): string {
  return `epoch-${epoch}`;
}

function parseTokenEpoch(authHeaderOrProtocol: string | undefined): number {
  const m = /epoch-(\d+)/.exec(authHeaderOrProtocol || "");
  return m ? Number(m[1]) : 0;
}

function normalizeCells(xs: Cell[]) {
  const byId = new Map(xs.map(c => [c.id, c]));
  return ITEM_IDS.map(id => {
    const c = byId.get(id)!;
    return {
      id: c.id,
      deleted: c.deleted,
      text: c.text,
      textClock: BigInt(c.textClock),
      textActor: c.textActor,
      done: c.done,
      doneClock: BigInt(c.doneClock),
      doneActor: c.doneActor,
    };
  });
}

function getVar(s: Record<string, unknown>, name: string): unknown {
  return s[name] ?? s[`folio_sync::${name}`];
}

class InMemorySyncSocket implements SyncSocket {
  readyState = 0; // CONNECTING
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;

  constructor(
    public readonly epoch: number,
    private readonly onClientFrame: (sock: InMemorySyncSocket, msg: { type: string; cells?: unknown }) => void,
    private readonly onClosed: (sock: InMemorySyncSocket) => void,
  ) {
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1; // OPEN
      this.onopen?.();
    });
  }

  send(data: string): void {
    if (this.readyState !== 1) return;
    const msg = JSON.parse(data) as { type: string; cells?: unknown };
    queueMicrotask(() => {
      if (this.readyState !== 1) return;
      this.onClientFrame(this, msg);
    });
  }

  deliverFromServer(payload: unknown): void {
    if (this.readyState !== 1) return;
    queueMicrotask(() => {
      if (this.readyState !== 1) return;
      this.onmessage?.({ data: encode(payload) });
    });
  }

  close(code = 1000): void {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    this.onClosed(this);
    this.onclose?.({ code });
  }
}

async function seedStorage(listId: string, cells: Cell[], epoch: number): Promise<void> {
  const db = await store.database();
  await new Promise<void>((resolveTx, rejectTx) => {
    const tx = db.transaction(["lists", "meta"], "readwrite");
    tx.oncomplete = () => resolveTx();
    tx.onerror = () => rejectTx(tx.error);
    tx.objectStore("lists").clear();
    tx.objectStore("lists").put({
      id: listId,
      cells: structuredClone(cells),
      editToken: epochToken(epoch),
      pendingCreate: false,
      dirty: false,
      revoked: false,
      opened: 1,
    });
    tx.objectStore("meta").put({ actor: 1n, clock: 1 }, "identity");
  });
}

async function readIdentityClock(): Promise<number> {
  const db = await store.database();
  return new Promise<number>((resolveReq, rejectReq) => {
    const req = db.transaction("meta").objectStore("meta").get("identity");
    req.onsuccess = () => resolveReq((req.result as { clock: number } | undefined)?.clock ?? 1);
    req.onerror = () => rejectReq(req.error);
  });
}

async function settleUntil(cond: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (await cond()) {
      // Allow trailing microtasks to finish cleanly
      await new Promise(r => setTimeout(r, 2));
      if (await cond()) return;
    }
    await new Promise(r => setTimeout(r, 2));
  }
  throw new Error(`Timed out waiting for real Sync to settle: ${label}`);
}

let globalTraceSeq = 0;
let previousSync: Sync | undefined;

function createRealSyncDriver() {
  let listId = "";
  let serverCells: Cell[] = [];
  let serverClock = 1;
  let serverEpoch = 1;
  let online = true;
  let syncStatus: SyncStatus = "offline";
  let sync: Sync | undefined;
  let activeSocket: InMemorySyncSocket | undefined;
  let networkListeners = new Set<() => void>();
  let pendingImport: { cells: Cell[]; epoch: number } | null = null;
  let inFlightFrames = 0;

  function emitNetwork() {
    for (const fn of networkListeners) fn();
  }

  function makeDeps(): Partial<SyncDeps> {
    return {
      store,
      isOnline: () => online,
      onNetworkChange: fn => {
        networkListeners.add(fn);
        return () => networkListeners.delete(fn);
      },
      baseUrl: () => "https://folio.test/",
      setTimeout: (fn, _ms) => setTimeout(fn, 60_000),
      clearTimeout: id => clearTimeout(id),
      fetch: async (_input: string, init?: RequestInit): Promise<SyncResponse> => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const reqEpoch = parseTokenEpoch(headers.Authorization);
        if (reqEpoch < serverEpoch) {
          return { ok: false, status: 403, json: async () => ({ error: "Revoked" }) };
        }
        return { ok: true, status: 200, json: async () => ({ cells: structuredClone(serverCells) }) };
      },
      openSocket: (_url: string, protocols: string[]): SyncSocket => {
        const authProto = protocols.find(p => p.startsWith("auth."));
        const sockEpoch = parseTokenEpoch(authProto);
        const sock = new InMemorySyncSocket(
          sockEpoch,
          (s, msg) => {
            inFlightFrames++;
            try {
              if (s.epoch < serverEpoch) {
                s.deliverFromServer({ type: "revoked" });
                s.close(4003);
                return;
              }
              if (msg.type === "hello") {
                s.deliverFromServer({ type: "state", cells: structuredClone(serverCells) });
              } else if (msg.type === "sync") {
                const incoming = decodeCells(msg.cells);
                serverCells = checkedMerge(serverCells, incoming);
                s.deliverFromServer({ type: "state", cells: structuredClone(serverCells) });
              }
            } finally {
              inFlightFrames--;
            }
          },
          s => {
            if (activeSocket === s) activeSocket = undefined;
          },
        );
        activeSocket = sock;
        return sock;
      },
    };
  }

  function startFreshSync() {
    sync?.stop();
    previousSync?.stop();
    activeSocket = undefined;
    networkListeners = new Set();
    sync = new Sync(
      listId,
      st => {
        syncStatus = st;
      },
      makeDeps(),
    );
    previousSync = sync;
    sync.start();
  }

  async function waitSettled(expectedStatuses: SyncStatus[], requireNotDirty = false) {
    await settleUntil(async () => {
      if (inFlightFrames > 0) return false;
      await sync?.flush();
      const list = await store.load(listId);
      if (!list) return false;
      if (!expectedStatuses.includes(syncStatus)) return false;
      if (requireNotDirty && list.dirty) return false;
      return true;
    }, `expected status in [${expectedStatuses.join(",")}] (current=${syncStatus})`);
  }

  return {
    async step(action: string, picks: Record<string, unknown>) {
      if (action === "init") {
        sync?.stop();
        previousSync?.stop();
        listId = `folio-mbt-${++globalTraceSeq}`;
        serverCells = initialCells();
        serverClock = 1;
        serverEpoch = 1;
        online = true;
        syncStatus = "connecting";
        pendingImport = null;
        inFlightFrames = 0;

        await seedStorage(listId, serverCells, 1);
        startFreshSync();
        await waitSettled(["synced"], true);
        return;
      }

      if (action === "localRename") {
        const i = Number(picks.i);
        const text = String(picks.text);
        const wasOpen = activeSocket?.readyState === 1;
        await store.edit(listId, { kind: "text", id: ITEM_IDS[i], text });
        if (wasOpen) {
          await waitSettled(["synced"], true);
        } else {
          await sync?.flush();
        }
        return;
      }

      if (action === "localRemove") {
        const i = Number(picks.i);
        const wasOpen = activeSocket?.readyState === 1;
        await store.edit(listId, { kind: "remove", id: ITEM_IDS[i] });
        if (wasOpen) {
          await waitSettled(["synced"], true);
        } else {
          await sync?.flush();
        }
        return;
      }

      if (action === "remoteEdit") {
        const i = Number(picks.i);
        const text = String(picks.text);
        const nextClock = Math.max(serverClock, maxClock(serverCells)) + 1;
        serverClock = nextClock;
        const targetId = ITEM_IDS[i];
        serverCells = serverCells.map(c => (c.id === targetId ? changeText(c, text, nextClock, 2n) : c));
        return;
      }

      if (action === "serverPush") {
        if (activeSocket && activeSocket.readyState === 1) {
          activeSocket.deliverFromServer({ type: "state", cells: structuredClone(serverCells) });
          await waitSettled(["synced"], true);
        }
        return;
      }

      if (action === "goOffline") {
        online = false;
        emitNetwork();
        await waitSettled(["offline"]);
        return;
      }

      if (action === "goOnline") {
        online = true;
        const list = (await store.load(listId))!;
        const willBeRevoked = Boolean(list.revoked) || parseTokenEpoch(list.editToken) < serverEpoch;
        emitNetwork();
        if (willBeRevoked) {
          await settleUntil(async () => {
            await sync?.flush();
            const cur = await store.load(listId);
            return syncStatus === "revoked" && Boolean(cur?.revoked);
          }, "goOnline -> revoked");
        } else {
          await waitSettled(["synced"], true);
        }
        return;
      }

      if (action === "rotateAccess") {
        serverEpoch += 1;
        if (activeSocket && activeSocket.readyState === 1) {
          const sock = activeSocket;
          sock.deliverFromServer({ type: "revoked" });
          sock.close(4003);
          await settleUntil(async () => {
            await sync?.flush();
            const cur = await store.load(listId);
            return syncStatus === "revoked" && Boolean(cur?.revoked) && activeSocket === undefined;
          }, "rotateAccess -> ws revoked");
        }
        return;
      }

      if (action === "startImport") {
        pendingImport = { cells: structuredClone(serverCells), epoch: serverEpoch };
        return;
      }

      if (action === "finishImport") {
        const snap = pendingImport!;
        pendingImport = null;
        await store.importShared({
          id: listId,
          cells: structuredClone(snap.cells),
          editToken: epochToken(snap.epoch),
          pendingCreate: false,
          dirty: false,
          opened: Date.now(),
        });
        if (online) {
          startFreshSync();
          if (snap.epoch < serverEpoch) {
            await settleUntil(async () => {
              await sync?.flush();
              const cur = await store.load(listId);
              return syncStatus === "revoked" && Boolean(cur?.revoked);
            }, "finishImport stale epoch -> revoked");
          } else {
            await waitSettled(["synced"], true);
          }
        } else {
          sync?.stop();
          activeSocket = undefined;
          syncStatus = "offline";
          startFreshSync();
          await waitSettled(["offline"]);
        }
        return;
      }

      throw new Error(`Unknown Quint action: ${action}`);
    },

    async getState() {
      const list = (await store.load(listId))!;
      const localClock = await readIdentityClock();
      return {
        serverCells: normalizeCells(canonical(serverCells)),
        serverClock: BigInt(serverClock),
        serverEpoch: BigInt(serverEpoch),
        localCells: normalizeCells(canonical(list.cells)),
        localClock: BigInt(localClock),
        clientEpoch: BigInt(parseTokenEpoch(list.editToken)),
        dirty: list.dirty,
        revoked: Boolean(list.revoked),
        online,
        wsOpen: activeSocket?.readyState === 1,
        syncStatus,
        hasPendingImport: pendingImport !== null,
      };
    },
  };
}

try {
  const report = await runQuintMBT({
    spec: "specs/folio-sync.qnt",
    main: "folio_sync",
    nTraces: 60,
    maxSteps: 25,
    seed: "0xf0110",
    invariant: "SyncSafety",
    requiredActions: [
      "localRename",
      "localRemove",
      "remoteEdit",
      "serverPush",
      "goOffline",
      "goOnline",
      "rotateAccess",
      "startImport",
      "finishImport",
    ],
    createDriver: createRealSyncDriver,
    extractSpecState(decoded: Record<string, unknown>) {
      return {
        serverCells: getVar(decoded, "serverCells"),
        serverClock: getVar(decoded, "serverClock"),
        serverEpoch: getVar(decoded, "serverEpoch"),
        localCells: getVar(decoded, "localCells"),
        localClock: getVar(decoded, "localClock"),
        clientEpoch: getVar(decoded, "clientEpoch"),
        dirty: getVar(decoded, "dirty"),
        revoked: getVar(decoded, "revoked"),
        online: getVar(decoded, "online"),
        wsOpen: getVar(decoded, "wsOpen"),
        syncStatus: getVar(decoded, "syncStatus"),
        hasPendingImport: getVar(decoded, "hasPendingImport"),
      };
    },
  });

  const summary = { traces: report.tracesReplayed, steps: report.totalSteps, actions: report.actionCounts };
  mkdirSync("artifacts", { recursive: true });
  writeFileSync("artifacts/mbt-sync.json", JSON.stringify(summary, null, 2));
  console.log("Real async Sync MBT conformance:", JSON.stringify(summary));
} finally {
  previousSync?.stop();
  store.closeStorage();
}
