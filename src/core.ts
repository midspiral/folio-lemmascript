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
  //@ ensures \result === (ac > bc || (ac === bc && aa >= ba))
  return ac > bc || (ac === bc && aa >= ba);
}

export function compatible(a: Cell, b: Cell): boolean {
  //@ ensures \result === ((a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text) && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done))
  return (a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text)
    && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done);
}

export function emptyCell(id: string): Cell {
  //@ ensures \result === { id: id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n }
  return { id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n };
}

export function mergeCell(a: Cell, b: Cell): Cell {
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
  //@ ensures \result === (c.deleted ? c : { id: c.id, deleted: c.deleted, text: text, textClock: clock, textActor: actor, done: c.done, doneClock: c.doneClock, doneActor: c.doneActor })
  return c.deleted ? c : { ...c, text, textClock: clock, textActor: actor };
}
export function changeDone(c: Cell, done: boolean, clock: number, actor: bigint): Cell {
  //@ ensures \result === (c.deleted ? c : { id: c.id, deleted: c.deleted, text: c.text, textClock: c.textClock, textActor: c.textActor, done: done, doneClock: clock, doneActor: actor })
  return c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor };
}
export function deleteCell(c: Cell): Cell {
  //@ ensures \result === { id: c.id, deleted: true, text: c.text, textClock: c.textClock, textActor: c.textActor, done: c.done, doneClock: c.doneClock, doneActor: c.doneActor }
  return { ...c, deleted: true };
}
