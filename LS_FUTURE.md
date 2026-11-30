# Future work for LemmaScript + Quint

The direction I would pursue is a more dependable way to connect implementation proofs, contract adequacy checks, and runtime behavior. Folio showed that generating Quint from LemmaScript contracts is useful. The next step is to make the assumptions around that generation visible and testable, then extend replay to the application code that actually schedules storage and network operations.

These are proposals based on [Folio’s retrospective](LS_RETROSPECTIVE.md), not implemented features or commitments. The baseline is the LemmaScript revision used here, `64126b4f7dc1cc2c4ca10c23d718cfa9e4c5c85a`. The work should build on existing facilities such as typed contract export, verification run logs, and proof-preserving regeneration.

I would prioritize the work in this order:

| Priority | Work | First useful outcome |
| --- | --- | --- |
| First | Strict contract export and provenance | Every required clause is emitted or causes an actionable failure |
| First | Explicit result domains and contract mutation | Missing identity and register guarantees are exposed as clearly as missing deletion preservation |
| Next | Modular proof composition and annotation support | Folio can use separate source modules without manually duplicating contracts in Dafny |
| Next | Translation and representation checks | Small examples detect disagreements between contract meanings across backends |
| Next | Replay through production synchronization | Generated schedules reproduce bugs in acknowledgements, storage, and reconnect handling |
| Later | Richer protocol properties | Creation, recovery, revocation, and conditional progress have explicit models and evidence |
| Later | Efficient verified implementations and reusable laws | Better runtime performance without weakening the specification |

**Make contract export auditable.** Folio’s [verification wrapper](scripts/verify.mjs) rejects “omitted” comments in generated Quint. That is useful protection, but it belongs in the compiler as structured diagnostics. A project should declare the functions and contracts it exports to its protocol model. Strict checking should cover those declarations and their specification dependencies. An unsupported required precondition, postcondition, or helper should fail with its source location and the unsupported construct.

An unused implementation helper need not have a Quint translation. The important distinction is whether something needed by the exported contract was lost. The compiler should also distinguish a successfully emitted relation with no automatic result enumerator from a relation that could not be emitted at all. Folio legitimately uses the former for structured cells.

The [Quint emitter](../LemmaScript/tools/src/quint-emit.ts) could return generated text plus a manifest recording source clauses, emitted predicates, helper dependencies, diagnostics, and the source and configuration hashes. Build this on [typed contract information](../LemmaScript/tools/src/info-command.ts), rather than introducing another parser. A failed generation must not leave an old artifact that later commands mistake for current output.

The acceptance test is straightforward: introduce an unsupported required expression, verify that export fails with a source-linked explanation, and verify that the protocol check cannot proceed using stale output. Removing Folio’s diagnostic-text scan should then preserve its protection.

**Treat result domains as part of the specification.** This is the most consequential modeling improvement. Folio’s model chooses candidates with the existing item ID and register tuples taken intact from the inputs. That makes the deletion experiment effective, but it can conceal other omissions: a missing identity postcondition cannot produce an incorrect ID if the candidate generator never offers one.

I would separate a declared finite universe from the contract being tested. For inputs `x`, let `U(x)` describe the result values considered by the experiment. The allowed results are those members of `U(x)` satisfying the exported postcondition. When a clause is removed, the universe should remain broad enough to expose the newly permitted behavior. In particular, it must not retain an optimization justified only by the removed clause.

For Folio, a small diagnostic universe could include a different item ID and independently chosen payload, counter, actor, checkbox, and deletion fields. Explicit bounds would keep it finite. Some combinations would be nonsensical under the full contract; excluding those combinations is precisely part of what the contract should demonstrate. The report should identify fields fixed by the model, fields varied independently, and values excluded by bounds.

A complete Cartesian product will quickly become expensive. Optimized enumerators are therefore useful, but should come with a bounded coverage check: every result in the declared universe satisfying the current contract must remain in the optimized domain. An optimization can depend on the contract if it is regenerated and checked again for each mutation. A handwritten domain without such evidence should be labeled as a restricted search.

Also check that a call’s preconditions hold, that its allowed-result set is nonempty, and that concrete results used in replay lie within the declared abstraction. Record deliberate bound cutoffs separately from contract failures. A clock ceiling that disables an edit should not quietly become evidence that recovery is safe.

A useful first milestone is to reproduce the existing deletion counterexample and add an identity-contract omission that the current domain masks. That would demonstrate an improvement in what the experiment can observe.

**Turn the single weakened-contract experiment into a reusable tool.** The existing [experiment](scripts/weak-contract.mjs) removes one exact line in a temporary copy. A general tool should mutate parsed clauses, keep the implementation unchanged, regenerate the contract, and run the associated invariants. Its report should identify which clause changed, which implementation proof obligations ran, which domain was used, and which invariant detected the change.

Several Folio experiments would be worth adding:

| Contract change | Independent property to challenge | Modeling change needed |
| --- | --- | --- |
| Remove deletion preservation | Observed removals remain removed | Both deletion values are candidates; this already works |
| Remove item-ID preservation | Merge preserves item identities and membership | Allow an incorrect ID in the result domain |
| Weaken the link between text and its stamp | The selected register corresponds to an admitted write | Vary register fields independently and retain write-history evidence |
| Remove unchanged-checkbox guarantees from a text update | Renaming preserves the checkbox register | Use a result relation for updates instead of an already deterministic selector |

The properties should express application requirements independently. Copying the mutated clause into an invariant can show a local discrepancy, but gives weaker evidence about whether the application actually needs that promise.

A mutation that survives is not automatically a missing test. It may be redundant, unreachable under the chosen environment, concealed by the candidate domain, or simply unexplored in the sampled runs. Reports should distinguish those cases from timeouts and translation failures. “Redundant” should require an equivalence argument within the stated scope; otherwise the result is inconclusive.

Precondition mutations deserve separate treatment. Strengthening a precondition can exclude inconvenient callers while leaving a function easy to verify. Call-site checks and reachability witnesses should make that loss of coverage visible. Require representative successful behavior alongside expected failures so that a disabled protocol cannot pass as a good specification.

**Make modular proofs compose without hidden assumptions.** Folio consolidated its pure core into one file because imported functions became assumed contracts and the necessary helper dependencies did not compose cleanly. The long-term solution is a verification dependency graph: each imported guarantee should identify the body and proof that justify it, the semantic options used, and whether that evidence matches the current source.

Existing [verification run logs](../LemmaScript/tools/src/run-log.ts) provide useful source and proof hashes. Extending that information to dependencies would help reviewers distinguish a checked module from a deliberately trusted external function. Hashes alone do not establish sound composition: dependency cycles need joint verification or an explicit sound rule, rather than allowing two unproved contracts to justify one another.

The first target should be modest: split Folio’s cells and collections again, verify both implementations and their dependency relationship, then break a callee’s body or change its precondition and observe the project check fail. Unsupported external behavior should remain visibly assumed.

Function-call composition needs attention too. Folio added two function-level postconditions to its editable Dafny companion because the generated standalone postcondition lemmas were insufficient for function callers. The emitter should support a way to expose those guarantees directly while preserving proof hooks and checking them against the body. Merely trusting the guarantee, or using it to discharge its own only proof obligation, would be an unacceptable shortcut.

Record updates in annotations are a smaller, useful improvement. Expressions such as “the old record with this field changed” should preserve the remaining fields without lengthy repetition. Start with pure records and explicit shallow-copy semantics. Adding a field to a record should not silently remove its preservation guarantee. Regeneration must continue to preserve handwritten proof additions.

**Check the translation and the representations, not just the application.** The compiler is part of the trusted path. I would add a regression corpus of small contracts evaluated through independently checked interpretations of the supported fragment, then compare their meaning with emitted Quint predicates and Dafny obligations. Existing typed contract export is a suitable interface for this work.

Good cases include record equality and updates, empty collections, quantifier bounds, conditional expressions, equal stamps with conflicting payloads, large replica IDs, and the boundary between JavaScript safe integers and mathematical integers. Preserve declared numeric and string semantics in the report. Differential testing would provide regression evidence; it would not prove the compiler correct.

The trace codec also needs explicit types. Folio’s [replay harness](test/mbt.ts) converts ITF integers to JavaScript numbers, which is adequate for its small modeled values. A reusable harness should preserve arbitrary integers, distinguish sets from ordered lists, and normalize only structures whose order is semantically irrelevant. Otherwise the comparison itself can lose information or hide an error.

There is a useful direct target here: verify and test that wire round-tripping preserves valid cells, and that equivalent admitted list states receive the same canonical representation. This addresses the actual JSON-property-order bug from Folio. It would connect a mathematical equality used in the proof to a concrete equality used by the sync client.

**Replay schedules through the production sync client.** Today, the trace driver calls production merge and update functions but implements its own network and recovery scheduler. The next adapter should exercise [the real synchronization code](src/sync.ts), with controlled storage, transport, timers, and connectivity events.

This requires explicit interfaces around effects, not automatic translation of the whole browser into Quint. The harness should be able to pause a read, delay a write completion, fail a transaction, deliver an old snapshot, close a connection, and restart a client. The application should execute its usual code through those interfaces.

Comparison should use a documented projection from runtime state to model state. Array ordering might be irrelevant for checklist membership, while dirty status, persisted counters, and acknowledgement status are observable and must remain visible. One abstract transition may correspond to several asynchronous runtime steps. Define the commit or observation point for each transition, and inspect intermediate safety events as well: waiting until everything settles could hide a premature “saved” notification.

The first negative controls should reproduce bugs close to those already encountered: the perpetual-saving loop, an import overwriting a concurrent local edit, and notification before durable commit. A later experiment can deliberately separate counter and data persistence to expose stamp reuse after recovery. These would test both the model’s requirements and the adapter’s ability to reach meaningful failure windows.

Retain independent integration and browser tests. A controlled adapter can establish useful correspondence without establishing that IndexedDB, service workers, or a hosted Durable Object behaves exactly like the adapter.

**Expand protocol coverage around concrete failure windows.** I would add small models incrementally rather than enlarge every aspect of Folio at once.

For creation and recovery, distinguish an attempted edit, an atomically committed edit, publication, acknowledgement, and restart. When modeling a transactional database, a crash should leave either the previous commit or the new commit; arbitrary torn transactions belong in a deliberately faulty implementation variant. Check that an acknowledged local save survives modeled recovery and that a retained identity never reuses a stamp. Model identity replacement separately when freshness cannot be preserved. Random identifiers still require an explicit uniqueness assumption or a separate probabilistic argument.

For access revocation, model a server authorization epoch, connections opened under an older epoch, delayed messages, and rotation. Specify the ordering point at which old access stops admitting new writes. Previously downloaded data remains outside that revocation guarantee. This would exercise a property that the merge algebra alone cannot establish.

For progress, replace reliance on the idealized `syncAll` action with explicit send, delivery, commit, acknowledgement, and retry transitions. State the assumptions: edits eventually stop, authorized clients remain connected long enough, storage succeeds, no permanent capacity rejection occurs, and eligible deliveries are eventually processed. If messages may be dropped forever, eventual convergence cannot be promised. Bounded progress tests, finite-state analysis under stated fairness conditions, and a general liveness proof should be reported as different results.

The acceptance criterion for each model extension should include a specific failing variant and a witness that the relevant scenario is reachable. Adding actors or increasing trace counts alone would not establish that a new failure window is covered.

**Keep proofs useful when implementations become efficient.** Folio’s recursive collection implementation was convenient to prove but expensive enough to require a 300-record limit. A useful next experiment is to replace repeated copying and lookup with an indexed or sorted implementation, while retaining the same membership, deletion, and register-selection specification.

The important result would be an implementation change that improves representative runtime measurements without changing the protocol’s required guarantees. Benchmark disjoint lists, overlapping snapshots, tombstones, and duplicate deliveries, and report allocations and latency alongside verification cost. An array implementation is not mathematically commutative as an ordered sequence merely because its lookup behavior is commutative; preserve that distinction in the equivalence relation.

The existing proof decomposition also suggests reusable libraries: ordered register selection, tombstone joins, unique-key collections, and lifting pointwise laws to collection laws. Each theorem should carry its premises, including equal-stamp payload compatibility. I would extract these only after a second case study demonstrates that the abstractions transfer; Folio alone is insufficient evidence for a general library design.

Tombstone collection would be a demanding later case study. In Folio’s current protocol, deleting the only deletion record while accepting arbitrarily old snapshots gives a direct resurrection scenario. Safe compaction would need an additional mechanism, such as evidence that all relevant replicas have advanced or an epoch change requiring old replicas to resynchronize. Quint could challenge that protocol while LemmaScript verifies the compaction operation. The model must explicitly account for indefinitely offline replicas.

**Make the evidence easy to review and reproduce.** The workflow should produce one report that links implementation and contract hashes, proof dependencies, emitted predicates, domain bounds, mutation outcomes, simulation seeds, trace artifacts, and the runtime adapter version. Build on the existing run-log and typed-info formats. Label deliberate external assumptions, bound cutoffs, untested operations, and failed or incomplete checks.

Counterexamples should point back to the source clause and show the first violated user-facing property. Preserve the original replayable trace; an optional reduction step can produce a shorter trace only after rechecking that it still demonstrates the same failure. A minimized abstract contract counterexample need not replay as a failure of the unchanged implementation, since its purpose may be to show a behavior that the weaker contract permits.

For delivery, I would make the first two changes strict export reporting and the broader Folio mutation suite. Those provide immediate, measurable improvements to the central generated-contract idea. Next, use proof composition and translation checks to make that foundation easier to trust and maintain. Then invest in the production-sync adapter and richer protocol properties, where the work is larger but the potential connection to real application bugs is stronger.

Beyond Folio, a job queue with leases, retries, cancellation, and worker crashes would be a useful test of the approach: the pure queue operations can have unbounded contracts, while time and concurrent workers create consequential protocol behavior. I would evaluate it by whether generated contracts and runtime replay expose distinct, understandable failures with a manageable amount of handwritten modeling. The aim is a workflow whose evidence stays clear as the application and its implementation evolve.
