# Folio: LemmaScript + Quint retrospective

Using LemmaScript and Quint together was worthwhile for Folio because it let me examine both sides of a contract: whether the production TypeScript implements it, and whether it promises enough for a replicated checklist. The strongest result was a concrete test of specification quality. The workflow also required substantial handwritten proof and model code, and integration tests found several bugs that directly affected the app.

This is my assessment of the implementation session, grounded in the artifacts we produced. [LS_LOG.md](LS_LOG.md) records the commands, results, and deployment details.

The generated-contract approach from [Quintet’s BLOG.md](https://github.com/midspiral/quintet-lemmascript/blob/main/BLOG.md) did carry over. The browser and Cloudflare Worker import the same [TypeScript core](src/core.ts). LemmaScript translates that code for Dafny verification and emits [Quint contract predicates](src/core.contracts.qnt) from its annotations. The handwritten [protocol model](specs/folio.qnt) chooses merge results that satisfy those predicates. I did not have to maintain a second implementation of the register-selection and deletion rules in Quint. The protocol actions and finite result domain still needed to be written manually.

The most convincing experiment was deleting one annotation:

```ts
//@ ensures \result.deleted === (a.deleted || b.deleted)
```

The implementation stayed unchanged and still verified against the weaker annotations. Regenerated Quint then allowed a deleted item to reappear. Its counterexample had three states: initialization, a deletion, and synchronization choosing a result that discarded the deletion marker. The weakened relation also allowed an unrelated item to become deleted. That made the missing promise easy to understand and inspect.

An implementation test would continue to see the correct deletion-preserving behavior of the unchanged code. Quint explored an alternative result admitted by the weaker contract. This is the benefit I would want to preserve in another case study. However, this was a deliberately constructed negative control. It showed that the pipeline could detect this contract omission; it was not an unsuspected protocol bug discovered during development.

Writing the proofs improved the design by forcing assumptions into the open. “Last writer wins” sounds sufficient to guarantee commutative merge, but two values with the same counter and replica ID can still disagree. Our tie rule would then favor whichever argument came first. The algebra therefore needs equal stamps to imply equal payloads. That premise appears in the proofs, and the runtime merge boundary rejects conflicting equal-stamp values. The proof does not establish that arbitrary clients use identities honestly.

The most useful proof decomposition was to reason about lists through lookup by item ID. First establish that looking up an item after collection merge agrees with merging its two cells. Then lift the cell laws to arbitrary finite collections. This gave us membership preservation, deletion preservation, and associativity, commutativity, and idempotence without requiring the arrays to have identical ordering. UI ordering could remain a separate concern. These are unbounded mathematical results under explicit premises, including unique IDs and positive register clocks.

There was more Dafny work than “annotate TypeScript and run the compiler” might suggest. The core is 87 lines, while the handwritten [collection proof](proofs/merge.dfy) is 152 lines. The collection-level laws live there; they are not all expressed as TypeScript postconditions or exported to Quint. The generated interface used by Quint is the cell-level contract. LemmaScript kept the executable implementation connected to the proof, but I still had to choose the abstraction and write the induction.

Three toolchain details caused avoidable friction. Splitting cells and collections into separate modules exposed imported functions as axiomatized contracts, with required transitive helper predicates unavailable in the generated collection target. Consolidating the core into one file made the proof dependencies explicit and brought the actual bodies into the final target. Modular contract reasoning is useful, but I wanted a clearer account of which implementations had been verified together. Separately, TypeScript postconditions became standalone Dafny lemmas, so function callers could not automatically use them; I added two verified function-level postconditions to the editable Dafny companion. Finally, object spread worked in TypeScript bodies but failed in annotation expressions, requiring verbose field-by-field result records. None of these required an upstream LemmaScript change, but they required knowledge of the generated backend.

Quint’s structured result domain was the most important modeling decision. The emitter gave me a relation, `mergeCell_ensures(a, b, result)`, but did not automatically enumerate arbitrary record results. I supplied candidates with the existing item ID, either input’s text register, either input’s checkbox register, and either deletion value. Filtering these candidates through the generated relation was compact and sufficient for the deletion experiment.

That domain also limits what the experiment can reveal. It fixes IDs and keeps each register’s payload and stamp together before the contract is checked. Consequently, a missing contract about IDs or register coherence could be concealed by the domain itself. Automatic generation reduces duplicated specifications, but the manually chosen candidate set remains part of the argument. I would review it alongside every contract mutation. Checking that result sets are nonempty was also useful: an impossible contract should fail validation rather than quietly disable the interesting transitions.

I also added a wrapper that rejects the emitter’s “omitted” diagnostics. A contract-generation pipeline should fail clearly when a required clause cannot be translated. Matching a diagnostic in generated text is a practical local safeguard; a supported strict mode would be preferable.

Folio was a good example of generated contracts for structured state, although its CRDT algebra does much of the work of tolerating message order and duplication. Once the algebra and deletion law hold, many delivery schedules lead to the same result. The short weak-contract counterexample illustrates that: it needs only a deletion and a merge. In this session, Quint’s clearest contribution was checking the adequacy of the contract and exercising modeled histories. I did not establish that it discovered a subtle scheduling bug that ordinary tests had missed.

The results support different kinds of confidence:

| Evidence | What it supports |
| --- | --- |
| Dafny: 40 verified, 0 errors | Implementation contracts and collection laws for arbitrary finite inputs satisfying their premises |
| Quint: 400 simulations, up to 30 steps | No violation found in sampled histories of the bounded model |
| Trace replay: 60 traces, 1,860 states compared | Agreement between the model and production core/update functions under the replay scheduler |
| Runtime suite: 12 passing tests, plus live Cloudflare checks | Specific storage, serialization, reconnect, access, and deployment behaviors |

These were bounded randomized simulations, not exhaustive model checking. The model has two pre-existing item IDs and assumes atomic persistence in its update transitions. It does not model item creation, interrupted database commits, or recovery after losing replica identity. Membership preservation is proved; fresh-ID allocation is tested rather than deductively established. Likewise, `syncAll` represents an already completed exchange and assigns the result to all participants. It does not prove that the real network eventually completes that exchange.

The [trace harness](test/mbt.ts) was useful, but its scope deserves precise wording. It calls production merge and update functions while providing an abstract network and recovery scheduler. It does not drive the actual browser synchronization loop or replay Durable Object requests. Calling that full application conformance would overstate the result.

The bug that most changed my assessment occurred outside the proof. The sync client could stay on “Saving” after the data had converged, because equivalent cells had different JSON property order. Sorting the item array was insufficient to canonicalize the serialized state. The [sync regression test](test/sync.test.ts) exposed the loop; normalizing each cell’s fields fixed it. The algebra was correct, but the application’s comparison of states was wrong.

Other boundary problems reinforced that lesson: an asynchronous import could overwrite edits saved while a request was in flight, and the local Worker test initially failed to preserve data across restart because the persistence configuration was wrong. Those needed transactional and integration checks. Formal verification helped define the core’s guarantees; testing established whether surrounding code used them correctly. Real-browser visual and offline-reload testing also remains outstanding because no browser was available during the session.

The proof-oriented implementation had a performance cost. Recursive array copying made the induction straightforward, but rough local measurements reached about 24 ms at 300 cells and 0.4 seconds at 800. The first version therefore caps retained records at 300. Those measurements are not a controlled benchmark, but they were enough to affect the product. I would measure representative workloads earlier and prove an efficient implementation against the same extensional specification.

For another iteration, I would prioritize:

1. **Broader contract mutations and explicit candidate-domain assumptions.** Exercise omissions in identity, register selection, and unchanged fields as well as deletion. Ensure the candidate generator actually permits the bad results each experiment intends to detect.
2. **Better proof composition in LemmaScript.** Make imported proof dependencies visible, make verified postconditions usable by function callers, and support ordinary record-update syntax in annotations.
3. **A stronger connection to the real sync loop.** Add traces around pending writes, acknowledgements, reconnects, and identity recovery, then replay them through production synchronization code with controlled storage and transport.
4. **A strict emission mode and clearer failure reports.** Unsupported required contracts should be hard errors with source locations, without a repository-specific diagnostic scan.

I would use this combination again for a small pure core whose guarantees matter across evolving state. In Folio, it made the assumptions reviewable and gave us a repeatable way to show why one missing promise mattered. I would budget explicitly for Dafny proofs, bounded-model design, runtime integration tests, and performance work; contract generation connects those activities, but does not eliminate them.
