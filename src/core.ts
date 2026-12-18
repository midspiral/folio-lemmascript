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
  //@ contract Last-writer-wins timestamp order: compares logical clocks first and breaks ties by actor ID.
  //@ ensures \result === (ac > bc || (ac === bc && aa >= ba))
  return ac > bc || (ac === bc && aa >= ba);
}

export function compatible(a: Cell, b: Cell): boolean {
  //@ contract Causal stamp consistency: two cells are compatible exactly when equal (clock, actor) stamps agree on the same text and done values.
  //@ ensures \result === ((a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text) && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done))
  return (a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text)
    && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done);
}

export function emptyCell(id: string): Cell {
  //@ contract Initial cell state: non-deleted, empty text, not done, with zeroed clocks and actor IDs for the given id.
  //@ ensures \result === { id: id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n }
  return { id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n };
}

export function mergeCell(a: Cell, b: Cell): Cell {
  //@ contract CRDT cell merge: for two cells with the same id, deletion is monotonic (once deleted stays deleted) and text and done each adopt the value and stamp with the higher (clock, actor) order.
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
  //@ contract Tombstone-safe text edit: ignores changes on a deleted cell; otherwise updates text along with its clock and actor stamp.
  //@ ensures \result === (c.deleted ? c : { ...c, text, textClock: clock, textActor: actor })
  return c.deleted ? c : { ...c, text, textClock: clock, textActor: actor };
}
export function changeDone(c: Cell, done: boolean, clock: number, actor: bigint): Cell {
  //@ contract Tombstone-safe completion toggle: ignores changes on a deleted cell; otherwise updates done along with its clock and actor stamp.
  //@ ensures \result === (c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor })
  return c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor };
}
export function deleteCell(c: Cell): Cell {
  //@ contract Marks a cell as deleted while preserving all of its other fields.
  //@ ensures \result === { ...c, deleted: true }
  return { ...c, deleted: true };
}
