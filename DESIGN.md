# Folio

Folio is a shared-checklist webapp for phone and laptop. It supports everyday lists, packing, and preparation, works offline after a list has been opened, and can be installed on a phone's home screen. It is useful alone across devices or with a small group.

## First version

- Create and name lists; add, rename, check, uncheck, and remove items.
- Make entry quick: Enter adds an item, large touch targets check it, and mistakes are easy to undo.
- Keep completed items accessible and show what remains.
- Duplicate a checklist into an unchecked fresh run with new list and item IDs.
- Show clear local-save and sync status. Sharing and first opening a remote list require connectivity.

## Sharing

Anyone with a long, random edit link can view and edit that list without an account. Links are unlisted and transferable: possession grants access. The creator receives a separate private management link for whole-list deletion and rotating shared access. Rotation blocks future synchronization through the old link; it cannot erase downloaded copies. Display names provide attribution, not authenticated identity.

## State and synchronization

Use a TypeScript client with IndexedDB for local persistence and a small sync service that durably stores each list's merged state. Start with full-state synchronization on connection and after changes.

The core is a state-based CRDT containing creation records, deletion markers, and per-item text and checkbox registers:

- Every creation has a fresh identity. Removing an item preserves a deletion marker; stale snapshots and edits cannot revive that identity. Undoing removal creates a fresh item.
- Causally later text or checkbox edits win. Concurrent edits use a deterministic order on Lamport counter and replica ID, without relying on wall-clock time.
- Persist local changes and the operation counter atomically before reporting them saved. Recovery that cannot preserve identity/counter freshness must allocate a new replica identity.
- Merge preserves creation and deletion evidence and selects the winning register values. Retain deletion markers in the first version.

## Generated-contract verification

Follow [Quintet's contract-generation approach](../quintet-lemmascript/BLOG.md): prove the code against its contracts, then check those contracts against the evolving system.

1. **LemmaScript:** prove the production TypeScript merge and update functions for arbitrary finite states. Target exact membership and deletion semantics, register selection, invariant preservation, and merge associativity, commutativity, and idempotence.
2. **Generated Quint:** emit types and pre/postcondition relations from those annotations. For structured merge results, supply a finite candidate-state domain filtered by the generated `merge_ensures` relation. Extend the emitter where necessary; unsupported required clauses must fail generation.
3. **Protocol model:** model a few replicas, offline edits, delayed/duplicate snapshots, and crash/restart. Check operation-ID freshness, deletion preservation, the conflict policy, and agreement after complete synchronization. Check preconditions and nonempty allowed-result sets.
4. **Runtime conformance:** replay Quint traces against the actual TypeScript core and sync shell. Use canonical states for comparison.

The signature experiment weakens the merge contract's requirement to retain deletion markers. The unchanged implementation should still satisfy the weaker contract, while Quint finds an allowed merge that lets a stale snapshot resurrect a removed item.

## First milestone and proof boundary

Build a usable two-browser demo: share a list, edit both copies offline, remove an item, reconnect with stale and duplicate snapshots, and reload. Include the contract-weakening counterexample.

Quint checks bounded protocol instances; LemmaScript proves the core's contracts for unbounded state sizes. Trace replay tests implementation conformance. Browser rendering, actual storage/network behavior, and access-token security remain outside the deductive proof.
