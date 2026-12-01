import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { merge, type Cell } from "../src/core";
import { applyLocal, applyRemote } from "../src/replica";

async function loadConnect() {
  for (const dir of [process.env.LEMMASCRIPT_QUINT_ROOT, ".tooling/lemmascript-quint", "../lemmascript-quint"].filter(Boolean) as string[]) {
    const local = resolve(dir, "dist/connect.js");
    if (existsSync(local)) return await import(pathToFileURL(local).href);
  }
  const pkg = "lemmascript-quint/connect";
  return await import(pkg);
}

const { runQuintMBT } = await loadConnect();

const initial = (): Cell[] =>
  ["a", "b"].map(id => ({
    id,
    deleted: false,
    text: "Item",
    textClock: 1,
    textActor: 9n,
    done: false,
    doneClock: 1,
    doneActor: 9n,
  }));

const sortCells = (xs: Cell[]): Cell[] => [...xs].sort((a, b) => a.id.localeCompare(b.id));
const normalizeCellBigInts = (c: Cell) => ({
  ...c,
  textClock: BigInt(c.textClock),
  doneClock: BigInt(c.doneClock),
});
const deletions = (xs: Cell[]): Set<string> => new Set(xs.filter(c => c.deleted).map(c => c.id));
const setUnion = <T>(...sets: Iterable<T>[]): Set<T> => {
  const out = new Set<T>();
  for (const s of sets) for (const x of s) out.add(x);
  return out;
};

type Replica = { cells: Cell[]; durable: Cell[]; clock: number; online: boolean; alive: boolean; removed: Set<string> };
type Packet = { id: bigint; target: number; cells: Cell[] };
type World = {
  replicas: Replica[];
  server: Cell[];
  messages: Packet[];
  delivered: Set<bigint>;
  nextId: bigint;
  serverRemoved: Set<string>;
  offlineEdit: boolean;
  recovered: boolean;
  duplicateDelivery: boolean;
};

function createDriver() {
  let state: World;
  return {
    getState() {
      return {
        ...state,
        server: sortCells(state.server).map(normalizeCellBigInts),
        replicas: state.replicas.map(r => ({
          ...r,
          clock: BigInt(r.clock),
          cells: sortCells(r.cells).map(normalizeCellBigInts),
          durable: sortCells(r.durable).map(normalizeCellBigInts),
        })),
        messages: state.messages.map(m => ({
          ...m,
          target: BigInt(m.target),
          cells: sortCells(m.cells).map(normalizeCellBigInts),
        })),
      };
    },
    step(action: string, p: Record<string, unknown>) {
      if (action === "init") {
        state = {
          replicas: [0, 1].map(() => ({
            cells: initial(),
            durable: initial(),
            clock: 1,
            online: true,
            alive: true,
            removed: new Set<string>(),
          })),
          server: initial(),
          messages: [],
          delivered: new Set<bigint>(),
          nextId: 0n,
          serverRemoved: new Set<string>(),
          offlineEdit: false,
          recovered: false,
          duplicateDelivery: false,
        };
        return;
      }
      const rIdx = p.r !== undefined ? Number(p.r) : 0;
      const r = state.replicas[rIdx];
      if (action === "rename" || action === "check" || action === "remove") {
        const iIdx = Number(p.i);
        const id = r.cells[iIdx].id;
        const change =
          action === "rename"
            ? { kind: "text" as const, id, text: String(p.text) }
            : action === "check"
              ? { kind: "check" as const, id, done: !r.cells[iIdx].done }
              : { kind: "remove" as const, id };
        const updated = applyLocal({ cells: r.cells, clock: r.clock, actor: BigInt(rIdx + 1) }, change);
        r.cells = updated.cells;
        r.durable = structuredClone(updated.cells);
        r.clock = updated.clock;
        if (action === "remove") r.removed = setUnion(r.removed, [id]);
        state.offlineEdit ||= !r.online;
      } else if (action === "send" || action === "serverSend") {
        state.messages.push({
          id: state.nextId++,
          target: action === "send" ? 2 : rIdx,
          cells: structuredClone(action === "send" ? r.cells : state.server),
        });
      } else if (action === "deliver") {
        const packet = state.messages[Number(p.p)];
        if (packet.target === 2) {
          state.server = merge(state.server, packet.cells);
          state.serverRemoved = setUnion(state.serverRemoved, deletions(packet.cells));
        } else {
          const receiver = state.replicas[packet.target];
          const updated = applyRemote(
            { cells: receiver.cells, clock: receiver.clock, actor: BigInt(packet.target + 1) },
            packet.cells,
          );
          receiver.cells = updated.cells;
          receiver.durable = structuredClone(updated.cells);
          receiver.clock = updated.clock;
          receiver.removed = setUnion(receiver.removed, deletions(packet.cells));
        }
        state.duplicateDelivery ||= state.delivered.has(packet.id);
        state.delivered = setUnion(state.delivered, [packet.id]);
      } else if (action === "drop") {
        state.messages.splice(Number(p.p), 1);
      } else if (action === "network") {
        r.online = !r.online;
      } else if (action === "crash") {
        r.cells = initial();
        r.alive = false;
      } else if (action === "recover") {
        r.cells = structuredClone(r.durable);
        r.alive = true;
        state.recovered = true;
      } else if (action === "syncAll") {
        const result = merge(state.server, merge(state.replicas[0].cells, state.replicas[1].cells));
        const removed = setUnion(state.serverRemoved, ...state.replicas.map(rep => rep.removed));
        state.server = result;
        state.serverRemoved = removed;
        state.replicas.forEach((replica, i) => {
          const updated = applyRemote({ cells: replica.cells, clock: replica.clock, actor: BigInt(i + 1) }, result);
          replica.cells = updated.cells;
          replica.durable = structuredClone(updated.cells);
          replica.clock = updated.clock;
          replica.removed = removed;
        });
      } else {
        throw new Error("Unknown model action: " + action);
      }
    },
  };
}

const report = await runQuintMBT({
  spec: "specs/folio.qnt",
  nTraces: 60,
  maxSteps: 30,
  seed: "0xf0110",
  invariant: "Safety",
  requiredActions: ["rename", "check", "remove", "send", "serverSend", "deliver", "drop", "network", "crash", "recover", "syncAll"],
  createDriver,
  extractSpecState(decoded: Record<string, unknown>) {
    const raw = (decoded.state ?? decoded["folio::state"]) as Record<string, unknown>;
    const sortSpecCells = (xs: unknown[]) =>
      [...xs].sort((a, b) => String((a as { id: string }).id).localeCompare(String((b as { id: string }).id)));
    return {
      ...raw,
      server: sortSpecCells(raw.server as unknown[]),
      replicas: (raw.replicas as Record<string, unknown>[]).map(r => ({
        ...r,
        cells: sortSpecCells(r.cells as unknown[]),
        durable: sortSpecCells(r.durable as unknown[]),
      })),
      messages: (raw.messages as Record<string, unknown>[]).map(m => ({
        ...m,
        cells: sortSpecCells(m.cells as unknown[]),
      })),
    };
  },
});

const summary = { traces: report.tracesReplayed, steps: report.totalSteps, actions: report.actionCounts };
mkdirSync("artifacts", { recursive: true });
writeFileSync("artifacts/mbt.json", JSON.stringify(summary, null, 2));
console.log("Model-based conformance:", JSON.stringify(summary));
