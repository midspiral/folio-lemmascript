/**
 * Negative controls reproducing Folio's real historical sync/storage bugs:
 *   1. Stuck "saving" loop when `receive` checks raw array order instead of
 *      `canonical(merged)` vs `canonical(incoming)` — real `storage.receive`
 *      converges in 1 round-trip; the buggy store loops indefinitely.
 *   2. Late shared-link import clobbering concurrent local edits — real
 *      `storage.importShared` merges via `applyRemote` and preserves both;
 *      a naive overwrite loses the concurrent edit immediately.
 */

import "fake-indexeddb/auto";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Cell } from "../src/core";
import * as store from "../src/storage";
import { Sync, type SyncSocket, type SyncStatus, type SyncStore } from "../src/sync";
import { decodeCells, encode } from "../src/wire";

after(() => {
  store.closeStorage();
});

async function runSyncRoundTrip(
  listId: string,
  serverCellsInReversedOrder: Cell[],
  injectedStore: SyncStore,
  maxFrames = 12,
): Promise<{ framesSent: number; finalStatus: SyncStatus; dirty: boolean }> {
  let framesSent = 0;
  const tracker: { status: SyncStatus } = { status: "connecting" };
  let sockRef: SyncSocket | undefined;

  const sync = new Sync(
    listId,
    s => {
      tracker.status = s;
    },
    {
      store: injectedStore,
      isOnline: () => true,
      onNetworkChange: () => () => {},
      baseUrl: () => "https://folio.test/",
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: id => clearTimeout(id),
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ cells: structuredClone(serverCellsInReversedOrder) }),
      }),
      openSocket: () => {
        const sock: SyncSocket = {
          readyState: 0,
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          send(data: string) {
            const msg = JSON.parse(data) as { type: string; cells?: unknown };
            if (msg.type === "hello") {
              queueMicrotask(() =>
                sock.onmessage?.({ data: encode({ type: "state", cells: serverCellsInReversedOrder }) }),
              );
              return;
            }
            if (msg.type === "sync") {
              framesSent++;
              if (framesSent >= maxFrames) {
                // Break the infinite loop so the test can assert it occurred
                sock.close(1000);
                return;
              }
              // Server echoes the semantically identical cells in its reversed array order
              decodeCells(msg.cells);
              queueMicrotask(() =>
                sock.onmessage?.({ data: encode({ type: "state", cells: serverCellsInReversedOrder }) }),
              );
            }
          },
          close(code = 1000) {
            if (sock.readyState === 3) return;
            (sock as { readyState: number }).readyState = 3;
            sock.onclose?.({ code });
          },
        };
        sockRef = sock;
        queueMicrotask(() => {
          (sock as { readyState: number }).readyState = 1;
          sock.onopen?.();
        });
        return sock;
      },
    },
  );

  try {
    sync.start();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      await sync.flush();
      if (tracker.status === "synced" || framesSent >= maxFrames) {
        await new Promise(r => setTimeout(r, 10));
        break;
      }
      await new Promise(r => setTimeout(r, 5));
    }
    const list = (await injectedStore.load(listId))!;
    return { framesSent, finalStatus: tracker.status, dirty: list.dirty };
  } finally {
    sync.stop();
    sockRef?.close(1000);
  }
}

test("negative control: non-canonical dirty check causes stuck saving loop; real storage.receive settles cleanly", async () => {
  const list = await store.create("Packing", ["Passport", "Tickets"]);
  await store.updateAccess(list.id, { pendingCreate: false });
  const reversedServerCells = [...list.cells].reverse();

  // 1. Real production storage.receive uses canonical() -> settles at "synced" with 0 redundant sync loops!
  const good = await runSyncRoundTrip(list.id, reversedServerCells, store);
  assert.equal(good.finalStatus, "synced");
  assert.equal(good.dirty, false);
  assert.equal(good.framesSent, 0, "canonical dirty check settles without looping");

  // 2. Negative control: buggy store compares raw array order without canonical() -> stuck "saving" loop!
  const buggyStore: SyncStore = {
    subscribe: store.subscribe,
    load: store.load,
    updateAccess: store.updateAccess,
    async receive(id: string, incoming: Cell[]) {
      const merged = await store.receive(id, incoming);
      // Buggy raw-order comparison (missing canonical()): order differs so dirty stays true forever!
      const rawDirty = encode(merged.cells) !== encode(incoming);
      const broken = { ...merged, dirty: rawDirty };
      await store.save(broken);
      return broken;
    },
  };

  const bad = await runSyncRoundTrip(list.id, reversedServerCells, buggyStore, 8);
  assert.ok(bad.framesSent >= 8, `expected buggy non-canonical receive to loop in saving (got ${bad.framesSent} frames)`);
  assert.equal(bad.dirty, true);
});

test("negative control: naive importShared clobbers concurrent local edit; real storage.importShared preserves it", async () => {
  // 1. Real storage.importShared preserves an edit made while the shared-link snapshot was in flight
  const listA = await store.create("Errands", ["Bank"]);
  const inFlightSnapshotA = structuredClone(listA);
  await store.edit(listA.id, { kind: "add", text: "Pharmacy (concurrent local edit)" });

  await store.importShared({
    ...inFlightSnapshotA,
    ownerToken: undefined,
    pendingCreate: false,
    dirty: false,
  });
  const afterGood = (await store.load(listA.id))!;
  assert.ok(
    afterGood.cells.some(c => c.text === "Pharmacy (concurrent local edit)"),
    "real importShared must preserve concurrent local edit",
  );
  assert.equal(afterGood.dirty, true, "real importShared must mark dirty so Sync uploads the preserved edit");

  // 2. Negative control: buggy importShared overwrites cells with incoming snapshot -> loses concurrent edit!
  const listB = await store.create("Errands", ["Bank"]);
  const inFlightSnapshotB = structuredClone(listB);
  await store.edit(listB.id, { kind: "add", text: "Pharmacy (concurrent local edit)" });

  await store.save({
    ...inFlightSnapshotB,
    ownerToken: listB.ownerToken,
    pendingCreate: false,
    dirty: false,
  });
  const afterBuggy = (await store.load(listB.id))!;
  assert.equal(
    afterBuggy.cells.some(c => c.text === "Pharmacy (concurrent local edit)"),
    false,
    "negative control confirms naive overwrite silently drops the concurrent local edit",
  );
});
