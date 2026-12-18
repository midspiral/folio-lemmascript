# Guarantees: src/core.ts

Generated: 2026-12-18

> Verification is **assumed** (run `lsc check` to discharge the proofs). This report vets only that each `//@ contract` faithfully describes its formal `requires`/`ensures`, via claimcheck's blind round-trip.

## Coverage

- **7** backed contracts: 7 confirmed, 0 disputed
- **0** gaps (contract with no formal spec behind it)

## Claimcheck Results

| Function | Contract | Status |
|----------|----------|--------|
| `stampGe` | Last-writer-wins timestamp order: compares logical clocks first and breaks ties by actor ID. | ✅ confirmed |
| `compatible` | Causal stamp consistency: two cells are compatible exactly when equal (clock, actor) stamps agree on the same text and done values. | ✅ confirmed |
| `emptyCell` | Initial cell state: non-deleted, empty text, not done, with zeroed clocks and actor IDs for the given id. | ✅ confirmed |
| `mergeCell` | CRDT cell merge: for two cells with the same id, deletion is monotonic (once deleted stays deleted) and text and done each adopt the value and stamp with the higher (clock, actor) order. | ✅ confirmed |
| `changeText` | Tombstone-safe text edit: ignores changes on a deleted cell; otherwise updates text along with its clock and actor stamp. | ✅ confirmed |
| `changeDone` | Tombstone-safe completion toggle: ignores changes on a deleted cell; otherwise updates done along with its clock and actor stamp. | ✅ confirmed |
| `deleteCell` | Marks a cell as deleted while preserving all of its other fields. | ✅ confirmed |

## Confirmed Guarantees

**Last-writer-wins timestamp order: compares logical clocks first and breaks ties by actor ID.** — `stampGe`
```
stampGe(ac: number, aa: bigint, bc: number, ba: bigint): boolean
  ensures \result === (ac > bc || (ac === bc && aa >= ba))
```
- Back-translation: This function returns true exactly when the pair (ac, aa) is lexicographically greater than or equal to the pair (bc, ba), comparing ac to bc first and using aa >= ba to break ties when ac === bc.

**Causal stamp consistency: two cells are compatible exactly when equal (clock, actor) stamps agree on the same text and done values.** — `compatible`
```
compatible(a: Cell, b: Cell): boolean
  ensures \result === ((a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text) && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done))
```
- Back-translation: This function returns true exactly when, for the text fields, either the text timestamps differ or the text actors differ or the text values are equal, and simultaneously, for the done fields, either the done timestamps differ or the done actors differ or the done values are equal.

**Initial cell state: non-deleted, empty text, not done, with zeroed clocks and actor IDs for the given id.** — `emptyCell`
```
emptyCell(id: string): Cell
  ensures \result === { id: id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n }
```
- Back-translation: This function returns exactly the Cell record with the given id, deleted set to false, text set to the empty string, textClock set to 0, textActor set to 0n, done set to false, doneClock set to 0, and doneActor set to 0n.

**CRDT cell merge: for two cells with the same id, deletion is monotonic (once deleted stays deleted) and text and done each adopt the value and stamp with the higher (clock, actor) order.** — `mergeCell`
```
mergeCell(a: Cell, b: Cell): Cell
  requires a.id === b.id
  ensures \result.id === a.id
  ensures \result.deleted === (a.deleted || b.deleted)
  ensures \result.text === (stampGe(a.textClock, a.textActor, b.textClock, b.textActor) ? a.text : b.text)
  ensures \result.textClock === (stampGe(a.textClock, a.textActor, b.textClock, b.textActor) ? a.textClock : b.textClock)
  ensures \result.textActor === (stampGe(a.textClock, a.textActor, b.textClock, b.textActor) ? a.textActor : b.textActor)
  ensures \result.done === (stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor) ? a.done : b.done)
  ensures \result.doneClock === (stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor) ? a.doneClock : b.doneClock)
  ensures \result.doneActor === (stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor) ? a.doneActor : b.doneActor)
```
- Back-translation: Given two cells with the same id, this function returns a cell whose id is that shared id, whose deleted field is the disjunction of the inputs' deleted fields, whose text/textClock/textActor triple is taken entirely from a if a's text stamp is greater than or equal to b's according to stampGe and otherwise entirely from b, and whose done/doneClock/doneActor triple is taken entirely from a if a's done stamp is greater than or equal to b's according to stampGe and otherwise entirely from b.

**Tombstone-safe text edit: ignores changes on a deleted cell; otherwise updates text along with its clock and actor stamp.** — `changeText`
```
changeText(c: Cell, text: string, clock: number, actor: bigint): Cell
  ensures \result === (c.deleted ? c : { ...c, text, textClock: clock, textActor: actor })
```
- Back-translation: This function returns c unchanged if c.deleted is true; otherwise it returns a copy of c with text replaced by the given text, textClock replaced by the given clock, and textActor replaced by the given actor.

**Tombstone-safe completion toggle: ignores changes on a deleted cell; otherwise updates done along with its clock and actor stamp.** — `changeDone`
```
changeDone(c: Cell, done: boolean, clock: number, actor: bigint): Cell
  ensures \result === (c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor })
```
- Back-translation: This function returns c unchanged if c.deleted is true; otherwise it returns a copy of c with done replaced by the given done value, doneClock replaced by the given clock, and doneActor replaced by the given actor.

**Marks a cell as deleted while preserving all of its other fields.** — `deleteCell`
```
deleteCell(c: Cell): Cell
  ensures \result === { ...c, deleted: true }
```
- Back-translation: This function returns a copy of c with deleted set to true.

