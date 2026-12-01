# Folio

An offline shared checklist for everyday plans. Create a list, send its edit link, and keep checking things off without an account. Opened lists and edits live in IndexedDB; a service worker keeps the app available offline. A separate management link rotates shared access or deletes a list.

Try the deployed app: [folio.lemmascript.app](https://folio.lemmascript.app/).

## Run and deploy

Use Node.js 24 or newer.

```sh
npm ci
npm run dev
```

The Vite server runs the frontend and a local Cloudflare Worker together. Service-worker caching is enabled in production builds. For production:

```sh
npx wrangler login
npm run deploy
```

Run the hosted integration check with `npm run test:live -- https://your-worker.workers.dev`. It creates an isolated test list and deletes it afterward.

One Cloudflare project serves static assets and one SQLite Durable Object per list. Wrangler creates the binding and applies the migration in `wrangler.jsonc`. Change the Worker name there when deploying your own instance. No database setup, application secrets, or separate frontend host is required.

The shared URL grants editing access. Keep the separate management URL private; find it under **Share list → Creator controls**. A link rotation stops future sync, but cannot remove copies already downloaded. Data is stored locally and on the server; it is not end-to-end encrypted.

V1 retains deletion markers and allows 300 records per list, including the title and removed items. **Start a fresh copy** creates an unchecked list with fresh identities. Clearing browser storage removes locally saved lists and credentials; keep their links if you need to restore access.

## Verification case study

Read [DESIGN.md](DESIGN.md) for the app and [LS_LOG.md](LS_LOG.md) for the implementation experience and measured results.

`src/core.ts` is production code with LemmaScript annotations. Its generated Quint contract constrains the protocol model's possible merge results. The app, Worker, and trace-replay harness use that same TypeScript implementation.

Install [Dafny](https://github.com/dafny-lang/dafny) and Quint 0.32.0 on your PATH, then build [LemmaScript](https://github.com/midspiral/LemmaScript) and [`lemmascript-quint`](https://github.com/midspiral/lemmascript-quint):

```sh
git clone https://github.com/midspiral/LemmaScript.git ../LemmaScript
(cd ../LemmaScript && npm ci && npm run build)
git clone https://github.com/midspiral/lemmascript-quint.git ../lemmascript-quint
(cd ../lemmascript-quint && npm ci && npm run build)
npm install --global @informalsystems/quint@0.32.0
npm run verify:all
```

If your checkouts live elsewhere, set `LEMMASCRIPT_ROOT` and `LEMMASCRIPT_QUINT_ROOT`. CI uses Dafny 4.11.0.

| Command | What it checks |
| --- | --- |
| `npm test` | Production build, merge properties, IndexedDB, offline shell, sync negative controls, and real Worker integration |
| `npm run verify:core` | Generated Dafny contracts and unbounded collection proofs |
| `npm run quint:check` | Generated contracts, 400 CRDT protocol traces (`specs/folio.qnt`), and 1,000 async sync/revocation traces (`specs/folio-sync.qnt`) |
| `npm run test:mbt` | Replay 60 CRDT traces (`test/mbt.ts`) + 60 async traces against real `Sync` & `storage.ts` (`test/mbt-sync.ts`) |
| `npm run test:weak-contract` | Remove one contract clause: Dafny succeeds, Quint finds resurrection |
| `npm run verify:all` | All of the above |

The weak-contract experiment changes a temporary copy, leaving production contracts intact. It writes its counterexample to `artifacts/weak-contract.itf.json`. Trace replay writes `artifacts/mbt.json`.

After changing annotated TypeScript, preserve manual proof additions with:

```sh
node ../LemmaScript/tools/dist/lsc.js regen --backend=dafny src/core.ts
npm run quint:gen
```

Generated files are checked in for review; do not edit `.dfy.gen` or `.contracts.qnt` directly. The handwritten collection proofs live in `proofs/merge.dfy`.

The formal results cover the pure core and a bounded protocol abstraction. They do not prove browser behavior, transport reliability, storage durability, or capability security; integration tests cover parts of those boundaries.
