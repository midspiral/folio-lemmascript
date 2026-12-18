# Guarantees: src/core.ts

Generated: 2026-12-18

> Verification is **assumed** (run `lsc check` to discharge the proofs). This report vets only that each `//@ contract` faithfully describes its formal `requires`/`ensures`, via claimcheck's blind round-trip.

## Coverage

- **7** backed contracts: 7 confirmed, 0 disputed
- **0** gaps (contract with no formal spec behind it)

## Claimcheck Results

| Function | Contract | Status |
|----------|----------|--------|
| `stampGe` | Returns true if and only if (ac, aa) is greater than or equal to (bc, ba) lexicographically: ac > bc, or ac === bc and aa >= ba. | ✅ confirmed |
| `compatible` | Returns true if and only if matching (textClock, textActor) implies equal text and matching (doneClock, doneActor) implies equal done. | ✅ confirmed |
| `emptyCell` | Returns an initial non-deleted Cell with the given id, empty text, done false, and all clocks and actors set to 0 (0n for bigint actors). | ✅ confirmed |
| `mergeCell` | Given two cells with the same id, returns a cell with that id, deleted equal to a.deleted || b.deleted, the text fields (text, textClock, textActor) selected from a if stampGe holds for a's text stamp over b's and from b otherwise, and the done fields (done, doneClock, doneActor) selected analogously by stampGe. | ✅ confirmed |
| `changeText` | Returns c unchanged if c.deleted is true; otherwise returns a copy of c with text, textClock, and textActor updated to the given values. | ✅ confirmed |
| `changeDone` | Returns c unchanged if c.deleted is true; otherwise returns a copy of c with done, doneClock, and doneActor updated to the given values. | ✅ confirmed |
| `deleteCell` | Returns a copy of c with deleted set to true and all other fields unchanged. | ✅ confirmed |

## Confirmed Guarantees

**Returns true if and only if (ac, aa) is greater than or equal to (bc, ba) lexicographically: ac > bc, or ac === bc and aa >= ba.** — `stampGe`
```
stampGe(ac: number, aa: bigint, bc: number, ba: bigint): boolean
  ensures \result === (ac > bc || (ac === bc && aa >= ba))
```
- Back-translation: This function returns true exactly when the pair (ac, aa) is lexicographically greater than or equal to the pair (bc, ba), comparing the number fields first and, if those are equal, comparing the bigint fields.

**Returns true if and only if matching (textClock, textActor) implies equal text and matching (doneClock, doneActor) implies equal done.** — `compatible`
```
compatible(a: Cell, b: Cell): boolean
  ensures \result === ((a.textClock !== b.textClock || a.textActor !== b.textActor || a.text === b.text) && (a.doneClock !== b.doneClock || a.doneActor !== b.doneActor || a.done === b.done))
```
- Back-translation: This function returns true exactly when both of the following hold: either the text stamps differ (different textClock or different textActor) or else the text values are equal; and either the done stamps differ (different doneClock or different doneActor) or else the done values are equal.

**Returns an initial non-deleted Cell with the given id, empty text, done false, and all clocks and actors set to 0 (0n for bigint actors).** — `emptyCell`
```
emptyCell(id: string): Cell
  ensures \result === { id: id, deleted: false, text: "", textClock: 0, textActor: 0n, done: false, doneClock: 0, doneActor: 0n }
```
- Back-translation: This function returns exactly a cell record with the given id, deleted set to false, text set to the empty string, textClock set to 0, textActor set to 0n, done set to false, doneClock set to 0, and doneActor set to 0n.

**Given two cells with the same id, returns a cell with that id, deleted equal to a.deleted || b.deleted, the text fields (text, textClock, textActor) selected from a if stampGe holds for a's text stamp over b's and from b otherwise, and the done fields (done, doneClock, doneActor) selected analogously by stampGe.** — `mergeCell`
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
- Back-translation: Given two cells with the same id, this function returns a cell whose id is that shared id; whose deleted field is the disjunction of the two deleted fields; whose text, textClock, and textActor are taken from a if a's text stamp is greater than or equal to b's text stamp according to stampGe, and otherwise from b; and whose done, doneClock, and doneActor are taken from a if a's done stamp is greater than or equal to b's done stamp according to stampGe, and otherwise from b.

**Returns c unchanged if c.deleted is true; otherwise returns a copy of c with text, textClock, and textActor updated to the given values.** — `changeText`
```
changeText(c: Cell, text: string, clock: number, actor: bigint): Cell
  ensures \result === (c.deleted ? c : { ...c, text, textClock: clock, textActor: actor })
```
- Back-translation: This function returns c unchanged if c.deleted is true; otherwise it returns a copy of c with text replaced by the given text, textClock replaced by the given clock, and textActor replaced by the given actor.

**Returns c unchanged if c.deleted is true; otherwise returns a copy of c with done, doneClock, and doneActor updated to the given values.** — `changeDone`
```
changeDone(c: Cell, done: boolean, clock: number, actor: bigint): Cell
  ensures \result === (c.deleted ? c : { ...c, done, doneClock: clock, doneActor: actor })
```
- Back-translation: This function returns c unchanged if c.deleted is true; otherwise it returns a copy of c with done replaced by the given done value, doneClock replaced by the given clock, and doneActor replaced by the given actor.

**Returns a copy of c with deleted set to true and all other fields unchanged.** — `deleteCell`
```
deleteCell(c: Cell): Cell
  ensures \result === { ...c, deleted: true }
```
- Back-translation: This function returns a copy of c with deleted set to true.

