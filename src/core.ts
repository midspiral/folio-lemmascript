export interface Cell {
  id: string;
  deleted: boolean;
  text: string;
  textClock: number;
  textActor: bigint;
  done: boolean;
  doneClock: number;
  doneActor: bigint;
}

export function stampGe(ac: number, aa: bigint, bc: number, ba: bigint): boolean {
  //@ contract Returns true if and only if (ac, aa) is greater than or equal to (bc, ba) lexicographically: ac > bc, or ac === bc and aa >= ba.
  //@ ensures \result === (ac > bc || (ac === bc && aa >= ba))
  return ac > bc || (ac === bc && aa >= ba);
}

export function compatible(a: Cell, b: Cell): boolean {
  //@ contract Returns true if and only if matching (textClock, textActor) implies equal text and matching (doneClock, doneActor) implies equal done.
  //@ ensures \result === ((a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text) && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done))
  return (a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text)
    && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done);
}

export function emptyCell(id: string): Cell {
  //@ contract Returns an initial non-deleted Cell with the given id, empty text, done false, and all clocks and actors set to 0 (0n for bigint actors).
  //@ ensures \result === { id: id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n }
  return { id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n };
}

export function mergeCell(a: Cell, b: Cell): Cell {
  //@ contract Given two cells with the same id, returns a cell with that id, deleted equal to a.deleted || b.deleted, the text fields (text, textClock, textActor) selected from a if stampGe holds for a's text stamp over b's and from b otherwise, and the done fields (done, doneClock, doneActor) selected analogously by stampGe.
  //@ requires a.id === b.id
  //@ ensures \result.id === a.id
  //@ ensures \result.deleted === (a.deleted || b.deleted)
  //@ ensures \result.text === (stampGe(a.textClock, a.textActor, b.textClock, b.textActor) ? a.text : b.text)
  //@ ensures \result.textClock === (stampGe(a.textClock, a.textActor, b.textClock, b.textActor) ? a.textClock : b.textClock)
  //@ ensures \result.textActor === (stampGe(a.textClock, a.textActor, b.textClock, b.textActor) ? a.textActor : b.textActor)
  //@ ensures \result.done === (stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor) ? a.done : b.done)
  //@ ensures \result.doneClock === (stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor) ? a.doneClock : b.doneClock)
  //@ ensures \result.doneActor === (stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor) ? a.doneActor : b.doneActor)
  const t = stampGe(a.textClock, a.textActor, b.textClock, b.textActor);
  const d = stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor);
  return {
    id: a.id, deleted: a.deleted || b.deleted,
    text: t ? a.text : b.text,
    textClock: t ? a.textClock : b.textClock,
    textActor: t ? a.textActor : b.textActor,
    done: d ? a.done : b.done,
    doneClock: d ? a.doneClock : b.doneClock,
    doneActor: d ? a.doneActor : b.doneActor,
  };
}

export function lookup(cells: Cell[], id: string): Cell {
  //@ decreases cells.length
  if (cells.length === 0) return emptyCell(id);
  return cells[0].id === id ? cells[0] : lookup(cells.slice(1), id);
}

export function hasId(cells: Cell[], id: string): boolean {
  //@ decreases cells.length
  if (cells.length === 0) return false;
  return cells[0].id === id || hasId(cells.slice(1), id);
}

export function upsert(cells: Cell[], cell: Cell): Cell[] {
  //@ decreases cells.length
  if (cells.length === 0) return [cell];
  if (cells[0].id === cell.id) return [mergeCell(cells[0], cell), ...cells.slice(1)];
  return [cells[0], ...upsert(cells.slice(1), cell)];
}

export function merge(a: Cell[], b: Cell[]): Cell[] {
  //@ decreases b.length
  if (b.length === 0) return a;
  return upsert(merge(a, b.slice(1)), b[0]);
}

export function changeText(c: Cell, text: string, clock: number, actor: bigint): Cell {
  //@ contract Returns c unchanged if c.deleted is true; otherwise returns a copy of c with text, textClock, and textActor updated to the given values.
  //@ ensures \result === (c.deleted ? c : { ...c, text, textClock: clock, textActor: actor })
  return c.deleted ? c : { ...c, text, textClock: clock, textActor: actor };
}
export function changeDone(c: Cell, done: boolean, clock: number, actor: bigint): Cell {
  //@ contract Returns c unchanged if c.deleted is true; otherwise returns a copy of c with done, doneClock, and doneActor updated to the given values.
  //@ ensures \result === (c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor })
  return c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor };
}
export function deleteCell(c: Cell): Cell {
  //@ contract Returns a copy of c with deleted set to true and all other fields unchanged.
  //@ ensures \result === { ...c, deleted: true }
  return { ...c, deleted: true };
}
