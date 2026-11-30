import { type Cell, compatible, merge } from "./core";
export const MAX_CELLS = 300;
export const MAX_BYTES = 1_000_000;
export const TITLE_ID = "@title";
export const MAX_CLOCK = Number.MAX_SAFE_INTEGER - 1;

export function encode(value: unknown): string {
  return JSON.stringify(value, (_, v) => typeof v === "bigint" ? v.toString() : v);
}

export function decodeCells(input: unknown): Cell[] {
  if (!Array.isArray(input) || input.length > MAX_CELLS) throw new Error("This list is too large.");
  const ids = new Set<string>();
  return input.map((raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid list data.");
    const c = raw as Record<string, unknown>;
    if (typeof c.id !== "string" || !/^(@title|[0-9a-f]{32}:[1-9][0-9]{0,15})$/.test(c.id) || ids.has(c.id)) throw new Error("Invalid or duplicate item identity.");
    ids.add(c.id);
    if (typeof c.text !== "string" || c.text.length > 500 || typeof c.deleted !== "boolean" || typeof c.done !== "boolean") throw new Error("Invalid item.");
    for (const k of ["textClock", "doneClock"]) {
      if (!Number.isSafeInteger(c[k]) || (c[k] as number) < 1 || (c[k] as number) > MAX_CLOCK) throw new Error("Invalid edit clock.");
    }
    const actor = (v: unknown): bigint => {
      const s = typeof v === "bigint" ? v.toString() : v;
      if (typeof s !== "string" || !/^[1-9][0-9]{0,38}$/.test(s)) throw new Error("Invalid replica.");
      const n = BigInt(s);
      if (n >= 1n << 128n) throw new Error("Invalid replica.");
      return n;
    };
    if (c.id === TITLE_ID && (c.deleted || c.done)) throw new Error("Invalid list title.");
    return { id:c.id, text:c.text, deleted:c.deleted, done:c.done,
      textClock:c.textClock as number, doneClock:c.doneClock as number,
      textActor:actor(c.textActor), doneActor:actor(c.doneActor) };
  });
}

export function assertCompatible(a: Cell[], b: Cell[]) {
  const byId = new Map(a.map(c => [c.id, c]));
  for (const c of b) {
    const old = byId.get(c.id);
    if (old && !compatible(old,c)) throw new Error("Conflicting edit identity. Keep a copy and reopen the shared list.");
  }
  if (new Set([...a,...b].map(c=>c.id)).size > MAX_CELLS) throw new Error("This list is full. Start a fresh copy.");
}

export function maxClock(cells: Cell[]): number {
  return cells.reduce((n,c)=>Math.max(n,c.textClock,c.doneClock),0);
}
export function canonical(cells: Cell[]): Cell[] {
  return cells.map(c=>({id:c.id,deleted:c.deleted,text:c.text,textClock:c.textClock,textActor:c.textActor,done:c.done,doneClock:c.doneClock,doneActor:c.doneActor})).sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
export function freshReplica(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return BigInt("0x"+Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("")) || 1n;
}
export function secret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
}

export function checkedMerge(a:Cell[],b:Cell[]):Cell[] {
  assertCompatible(a,b);
  const result=encode(canonical(a))===encode(canonical(b)) ? a : merge(a,b);
  if(new TextEncoder().encode(encode(result)).length>MAX_BYTES)throw new Error("This list is too large. Make a fresh copy.");
  return result;
}
