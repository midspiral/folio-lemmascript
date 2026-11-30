# Folio: LemmaScript implementation log

## Scope

Implement the production offline checklist and Cloudflare sync service from DESIGN.md. The central experiment is generated Quint contracts, including a deliberately weakened deletion-preservation contract; model-based testing alone is not a substitute.

## Starting observations

- The existing Quint emitter supports structured postcondition relations, but automatically enumerates only Boolean and bounded integer results. Folio will provide finite candidate domains at the protocol boundary.
- LWW merge laws require equal operation stamps to have equal payloads. The runtime must enforce compatibility and the proof must state this assumption explicitly.
- Cloudflare deployment uses one Workers project, SQLite Durable Objects, and hibernating WebSockets. Formal tools remain development/CI dependencies.

## Proof and contract boundary

The first split into cell and collection modules exposed a real toolchain boundary: imported functions become axiomatized contracts, and transitive helper predicates were not available in the generated collection file. I consolidated the verified implementation into `src/core.ts`. The final proof target contains actual bodies, rather than relying on imported function axioms.

The array proof is extensional: `LookupMerge` connects the recursive implementation to per-item merge, then lifts the cell algebra to arbitrary finite lists. Order is a presentation concern; unique IDs, positive register clocks, and equal-stamp payload compatibility are explicit premises. Two function-level postconditions (lookup ID and merged-cell ID) were added to the editable Dafny companion to support composition.

The existing Quint emitter was sufficient for structured cell relations. The model enumerates a small candidate domain and filters it with generated `mergeCell_ensures`; it does not implement the merge rule separately. The verification wrapper rejects the emitter's “omitted” diagnostics so unsupported contracts cannot silently weaken the interface.

One annotation-language limitation surfaced: object spreads work in TypeScript bodies, but `//@ ensures` does not parse `{ ...c, field: value }`. I kept the production spreads and expanded the record fields in the postconditions.

## Runtime findings

- Real Worker tests exercise authenticated WebSockets, stale snapshots after deletion, link rotation, and persistence across a complete runtime restart.
- Miniflare 5's legacy-options converter silently omitted the old `durableObjectsPersist` option. A failed restart test caught this; the harness now uses `resourcePersistencePath` explicitly.
- An asynchronous initial import could overwrite edits another tab saved while the GET was in flight. Imports now merge inside the same IndexedDB transaction that preserves the local clock and credentials.
- WebSocket authentication moved into the upgrade handshake, preventing anonymous peers from occupying the connection slots. A reconnect checks HTTP access first so offline revocation becomes a clear app state.
- Management capabilities are kept out of ordinary creator navigation URLs. The private management link is available explicitly in Creator controls.
- State is persisted before it becomes the server's in-memory committed record or is broadcast.
- The initial recursive merge is easy to prove but expensive at large sizes: approximately 24 ms at 300 cells and 0.4 s at 800 on this machine. V1 caps retained records (including tombstones and the title) at 300, skips identical-snapshot merges, and checks merged payload size before persistence. Optimizing this implementation behind the same contract is future work.

## Results (2026-11-30)

The production build and all 12 runtime tests pass. A clean `npm run dev` startup, frontend module loading, and local Worker create/read/delete also passed. The final changes outside the verified core were followed by another runtime-suite run and another trace replay.

| Check | Observed result |
| --- | --- |
| LemmaScript / Dafny | 40 verified, 0 errors, including the standalone collection proofs |
| Strong generated-contract model | 400 simulations, up to 30 steps, seed `0xf0110`; no invariant violation found |
| Scenario witnesses | Offline edits in 276/400 traces; crash recovery in 379; duplicate delivery in 164 |
| Runtime conformance | 60 traces, 1,860 states compared; every modeled action exercised |
| Weakened contract | Unchanged implementation verifies against the weaker annotations: 12 verified, 0 errors; Quint finds a 3-state counterexample |
| Runtime tests | Merge properties, wire validation, IndexedDB transactions/reload, clock exhaustion, import races, sync reconnect/revocation, production service-worker cache, and real Worker restart |

These are randomized bounded Quint simulations, not exhaustive model checking. The collection proofs are deductive and quantify over arbitrary finite arrays satisfying their premises.

### The contract experiment

The experiment removes exactly this annotation from a temporary copy of `src/core.ts`:

```ts
//@ ensures \result.deleted === (a.deleted || b.deleted)
```

No implementation statement changes. Dafny verifies the remaining contracts. Regenerating Quint permits a result with `deleted: false` even after receiving a deletion marker.

The counterexample is initialization, replica 1 deleting item `a`, then complete synchronization choosing a permitted result that revives `a`. The recorded result also spuriously deletes `b`: removing the equality leaves deletion unconstrained in both directions. Restoring the clause excludes these results.

The experiment verifies the generated source/annotation obligations in isolation; its count excludes the standalone collection lemmas from the full proof run. It writes evidence to `artifacts/weak-contract.itf.json` and never weakens the deployed code. This demonstrates a contract insufficiency, not a failure of the actual merge implementation.

### What the model covers

The protocol model uses two replicas, two pre-existing item IDs, a server, six queued snapshots, and an edit-clock bound of seven. Delivery can be delayed, repeated, or dropped; replicas can disconnect, crash, and recover. Every admitted merge is filtered through generated `mergeCell_ensures`. Local updates use functions extracted from their exact result contracts.

The finite candidate domain fixes item IDs and chooses the text and checkbox register tuples from the two inputs, while allowing both deletion values. It is deliberately broad enough to expose the weakened deletion clause; it does not enumerate every arbitrary record that an otherwise weakened contract might permit.

Creation and new-ID allocation are covered by the unbounded membership/merge lemmas and runtime tests, rather than an add-item transition in this model. The model checks compatible stamps, persisted counters, deletion preservation, and nonempty contract result sets. `syncAll` abstracts a completed exchange; it does not prove delivery fairness or eventual network progress. The trace harness replays production `applyLocal`, `applyRemote`, and merge code with an abstract network/recovery scheduler; it does not replay browser events or Durable Object RPCs. Separate integration tests exercise those storage and Worker interfaces.

### A useful failure outside the proof

A browser-sync-shell regression initially ran forever in “Saving.” The data had converged, but JSON object property order differed between locally constructed cells and decoded snapshots. Sorting only the array did not make their serialized representation canonical. Normalizing cell fields fixed acknowledgement detection; the regression now verifies offline upload, a single connection during overlapping reconnect events, and access revocation.

This was the clearest practical lesson: algebraic convergence can be correct while the app's observation of convergence is wrong. Testing the shell around the verified core was necessary.

All saved lists now reconnect in the background, so switching the selected list does not strand an offline edit. A separate boundary test checks that exhausted Lamport clocks reject unsafe edits while a fresh list can allocate a new replica identity.

## Reproduction and remaining limits

`npm run verify:all` runs the full local pipeline. [README.md](README.md) records setup and individual commands; CI pins LemmaScript to `64126b4f7dc1cc2c4ca10c23d718cfa9e4c5c85a`, Quint to 0.32.0, and Dafny to 4.11.0. This session used Node 26.12.1, Quint 0.32.0, and the local Dafny executable (which reports `0.0.0.0` as its version). The configured GitHub workflow has not run in this session.

No changes to LemmaScript itself were necessary. The main tooling friction was imported-contract axiomatization, composing function postconditions, annotation syntax for record spreads, and defining a finite structured-result domain. The resulting contract boundary is compact; most application complexity remains in persistence, synchronization, and access handling.

The proof assumes unique IDs, positive register clocks, and identical payloads for equal stamps. Runtime decoding and merge admission enforce the representable parts of these premises. Replica IDs are random 128-bit values; the proof does not establish collision resistance, honest client behavior, or capability security. The recursive implementation is mathematically unbounded but operationally capped at 300 retained records.

No browser was exposed by the browser-control runtime (`agent.browsers.list()` returned an empty list). Consequently, visual/mobile QA, real two-browser offline reload, and home-screen installation remain unverified here. The production service worker was executed against a simulated Cache API, and the real sync client was tested with IndexedDB and a controlled transport; these checks do not replace that browser pass. Named collaborator attribution and presence indicators are outside this first implementation.

## Cloudflare deployment

Published at [folio-lemmascript.namin.workers.dev](https://folio-lemmascript.namin.workers.dev). Wrangler uploaded the production static assets and Worker and created the SQLite Durable Object binding from the committed migration. No application secrets or separate services were needed.

`npm run test:live -- https://folio-lemmascript.namin.workers.dev` passed against the deployment: app assets and shared-route loading, two authenticated WebSocket clients, independent text/checkbox edits, deletion surviving a stale snapshot, duplicate delivery, a 12-second idle period followed by a WebSocket message, owner-only link rotation, revocation of live connections, and access with the replacement link. The smoke test deleted its temporary list afterward.

The idle/wake check exercises the hibernation-compatible path but does not establish that Cloudflare actually evicted the object. A complete runtime restart with persisted state is checked separately in Miniflare. The broader deployment acceptance checklist in DESIGN.md still needs the real-browser pass described above.
