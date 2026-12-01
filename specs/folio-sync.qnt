// Folio Sync Protocol — Real Async `Sync` + `storage.ts` + Access-Epoch Revocation
//
// Models the client-server synchronization shell (`src/sync.ts` + `src/storage.ts`)
// over the LemmaScript-verified CRDT core (`src/core.contracts.qnt`):
//   - Online & offline local edits (rename / check / remove)
//   - Concurrent remote collaborator edits & server WebSocket broadcasts
//   - Access-epoch rotation & revocation (both while connected via WS 4003/revoked
//     and while offline via HTTP 403 on reconnect)
//   - In-flight shared-link imports (`importShared`) racing with local edits and
//     access rotations — proving zero lost edits and no stuck "saving" loop.

module folio_sync {
  import core_contracts.* from "../src/core.contracts"

  pure val TITLE_ID = "@title"
  pure val ITEM_1 = "00000000000000000000000000000001:1"
  pure val ITEM_2 = "00000000000000000000000000000001:2"

  pure def initialCell(id: str, text: str): Cell = {
    id: id,
    deleted: false,
    text: text,
    textClock: 1,
    textActor: 9,
    done: false,
    doneClock: 1,
    doneActor: 9,
  }

  pure val INITIAL_CELLS: List[Cell] = [
    initialCell(TITLE_ID, "Groceries"),
    initialCell(ITEM_1, "Apples"),
    initialCell(ITEM_2, "Coffee"),
  ]

  pure def max2(a: int, b: int): int = if (a > b) a else b

  pure def clockOf(xs: List[Cell]): int =
    xs.foldl(0, (n, c) => max2(n, max2(c.textClock, c.doneClock)))

  pure def mergeCellDet(a: Cell, b: Cell): Cell = {
    val tA = stampGe(a.textClock, a.textActor, b.textClock, b.textActor)
    val dA = stampGe(a.doneClock, a.doneActor, b.doneClock, b.doneActor)
    {
      id: a.id,
      deleted: a.deleted or b.deleted,
      text: if (tA) a.text else b.text,
      textClock: if (tA) a.textClock else b.textClock,
      textActor: if (tA) a.textActor else b.textActor,
      done: if (dA) a.done else b.done,
      doneClock: if (dA) a.doneClock else b.doneClock,
      doneActor: if (dA) a.doneActor else b.doneActor,
    }
  }

  pure def mergeLists(a: List[Cell], b: List[Cell]): List[Cell] =
    [mergeCellDet(a[0], b[0]), mergeCellDet(a[1], b[1]), mergeCellDet(a[2], b[2])]

  pure def deletedIds(xs: List[Cell]): Set[str] =
    xs.indices().filter(i => xs[i].deleted).map(i => xs[i].id)

  // ── Protocol State ───────────────────────────────────────────

  var serverCells: List[Cell]
  var serverClock: int
  var serverEpoch: int

  var localCells: List[Cell]
  var localClock: int
  var clientEpoch: int
  var dirty: bool
  var revoked: bool

  var online: bool
  var wsOpen: bool
  var syncStatus: str

  // In-flight shared-link import snapshot (models slow fetch racing with local edits)
  var hasPendingImport: bool
  var pendingImportCells: List[Cell]
  var pendingImportEpoch: int

  // Ghost monotonicity trackers & non-vacuity witness counters
  var highestLocalTextClock: List[int]
  var highestLocalDoneClock: List[int]
  var everDeletedLocally: Set[str]

  var offlineRevokeCount: int
  var lateImportPreservedCount: int
  var reauthorizedCount: int
  var remotePushCount: int

  pure def bumpHighestText(prev: List[int], xs: List[Cell]): List[int] =
    [max2(prev[0], xs[0].textClock), max2(prev[1], xs[1].textClock), max2(prev[2], xs[2].textClock)]

  pure def bumpHighestDone(prev: List[int], xs: List[Cell]): List[int] =
    [max2(prev[0], xs[0].doneClock), max2(prev[1], xs[1].doneClock), max2(prev[2], xs[2].doneClock)]

  // ── Actions ──────────────────────────────────────────────────

  action init = all {
    serverCells' = INITIAL_CELLS,
    serverClock' = 1,
    serverEpoch' = 1,
    localCells' = INITIAL_CELLS,
    localClock' = 1,
    clientEpoch' = 1,
    dirty' = false,
    revoked' = false,
    online' = true,
    wsOpen' = true,
    syncStatus' = "synced",
    hasPendingImport' = false,
    pendingImportCells' = INITIAL_CELLS,
    pendingImportEpoch' = 1,
    highestLocalTextClock' = [1, 1, 1],
    highestLocalDoneClock' = [1, 1, 1],
    everDeletedLocally' = Set(),
    offlineRevokeCount' = 0,
    lateImportPreservedCount' = 0,
    reauthorizedCount' = 0,
    remotePushCount' = 0,
  }

  action localRename(i: int, text: str): bool = {
    val nextClock = max2(localClock, clockOf(localCells)) + 1
    val edited = localCells.replaceAt(i, changeText(localCells[i], text, nextClock, 1))
    val merged = mergeLists(serverCells, edited)
    all {
      not(revoked),
      i >= 1 and i <= 2,
      not(localCells[i].deleted),
      localClock < 10,
      if (wsOpen) all {
        serverCells' = merged,
        localCells' = merged,
        localClock' = max2(nextClock, clockOf(merged)),
        dirty' = false,
        syncStatus' = "synced",
        highestLocalTextClock' = bumpHighestText(highestLocalTextClock, merged),
        highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, merged),
        everDeletedLocally' = everDeletedLocally.union(deletedIds(merged)),
      } else all {
        serverCells' = serverCells,
        localCells' = edited,
        localClock' = nextClock,
        dirty' = true,
        syncStatus' = syncStatus,
        highestLocalTextClock' = bumpHighestText(highestLocalTextClock, edited),
        highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, edited),
        everDeletedLocally' = everDeletedLocally.union(deletedIds(edited)),
      },
      serverClock' = serverClock,
      serverEpoch' = serverEpoch,
      clientEpoch' = clientEpoch,
      revoked' = revoked,
      online' = online,
      wsOpen' = wsOpen,
      hasPendingImport' = hasPendingImport,
      pendingImportCells' = pendingImportCells,
      pendingImportEpoch' = pendingImportEpoch,
      offlineRevokeCount' = offlineRevokeCount,
      lateImportPreservedCount' = lateImportPreservedCount,
      reauthorizedCount' = reauthorizedCount,
      remotePushCount' = remotePushCount,
    }
  }

  action localRemove(i: int): bool = {
    val nextClock = max2(localClock, clockOf(localCells)) + 1
    val edited = localCells.replaceAt(i, deleteCell(localCells[i]))
    val merged = mergeLists(serverCells, edited)
    all {
      not(revoked),
      i >= 1 and i <= 2,
      not(localCells[i].deleted),
      localClock < 10,
      if (wsOpen) all {
        serverCells' = merged,
        localCells' = merged,
        localClock' = max2(nextClock, clockOf(merged)),
        dirty' = false,
        syncStatus' = "synced",
        highestLocalTextClock' = bumpHighestText(highestLocalTextClock, merged),
        highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, merged),
        everDeletedLocally' = everDeletedLocally.union(deletedIds(merged)),
      } else all {
        serverCells' = serverCells,
        localCells' = edited,
        localClock' = nextClock,
        dirty' = true,
        syncStatus' = syncStatus,
        highestLocalTextClock' = bumpHighestText(highestLocalTextClock, edited),
        highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, edited),
        everDeletedLocally' = everDeletedLocally.union(deletedIds(edited)),
      },
      serverClock' = serverClock,
      serverEpoch' = serverEpoch,
      clientEpoch' = clientEpoch,
      revoked' = revoked,
      online' = online,
      wsOpen' = wsOpen,
      hasPendingImport' = hasPendingImport,
      pendingImportCells' = pendingImportCells,
      pendingImportEpoch' = pendingImportEpoch,
      offlineRevokeCount' = offlineRevokeCount,
      lateImportPreservedCount' = lateImportPreservedCount,
      reauthorizedCount' = reauthorizedCount,
      remotePushCount' = remotePushCount,
    }
  }

  action remoteEdit(i: int, text: str): bool = {
    val nextClock = max2(serverClock, clockOf(serverCells)) + 1
    val updated = serverCells.replaceAt(i, changeText(serverCells[i], text, nextClock, 2))
    all {
      i >= 1 and i <= 2,
      not(serverCells[i].deleted),
      serverClock < 10,
      serverCells' = updated,
      serverClock' = nextClock,
      serverEpoch' = serverEpoch,
      localCells' = localCells,
      localClock' = localClock,
      clientEpoch' = clientEpoch,
      dirty' = dirty,
      revoked' = revoked,
      online' = online,
      wsOpen' = wsOpen,
      syncStatus' = syncStatus,
      hasPendingImport' = hasPendingImport,
      pendingImportCells' = pendingImportCells,
      pendingImportEpoch' = pendingImportEpoch,
      highestLocalTextClock' = highestLocalTextClock,
      highestLocalDoneClock' = highestLocalDoneClock,
      everDeletedLocally' = everDeletedLocally,
      offlineRevokeCount' = offlineRevokeCount,
      lateImportPreservedCount' = lateImportPreservedCount,
      reauthorizedCount' = reauthorizedCount,
      remotePushCount' = remotePushCount,
    }
  }

  action serverPush: bool = {
    val merged = mergeLists(localCells, serverCells)
    all {
      wsOpen,
      serverCells != localCells,
      serverCells' = merged,
      localCells' = merged,
      localClock' = max2(localClock, clockOf(merged)),
      dirty' = false,
      syncStatus' = "synced",
      highestLocalTextClock' = bumpHighestText(highestLocalTextClock, merged),
      highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, merged),
      everDeletedLocally' = everDeletedLocally.union(deletedIds(merged)),
      remotePushCount' = remotePushCount + 1,
      serverClock' = serverClock,
      serverEpoch' = serverEpoch,
      clientEpoch' = clientEpoch,
      revoked' = revoked,
      online' = online,
      wsOpen' = wsOpen,
      hasPendingImport' = hasPendingImport,
      pendingImportCells' = pendingImportCells,
      pendingImportEpoch' = pendingImportEpoch,
      offlineRevokeCount' = offlineRevokeCount,
      lateImportPreservedCount' = lateImportPreservedCount,
      reauthorizedCount' = reauthorizedCount,
    }
  }

  action goOffline: bool = all {
    online,
    online' = false,
    wsOpen' = false,
    syncStatus' = "offline",
    serverCells' = serverCells,
    serverClock' = serverClock,
    serverEpoch' = serverEpoch,
    localCells' = localCells,
    localClock' = localClock,
    clientEpoch' = clientEpoch,
    dirty' = dirty,
    revoked' = revoked,
    hasPendingImport' = hasPendingImport,
    pendingImportCells' = pendingImportCells,
    pendingImportEpoch' = pendingImportEpoch,
    highestLocalTextClock' = highestLocalTextClock,
    highestLocalDoneClock' = highestLocalDoneClock,
    everDeletedLocally' = everDeletedLocally,
    offlineRevokeCount' = offlineRevokeCount,
    lateImportPreservedCount' = lateImportPreservedCount,
    reauthorizedCount' = reauthorizedCount,
    remotePushCount' = remotePushCount,
  }

  action goOnline: bool = {
    val isRevokedNow = revoked or (clientEpoch < serverEpoch)
    val merged = mergeLists(localCells, serverCells)
    all {
      not(online),
      online' = true,
      if (isRevokedNow) all {
        revoked' = true,
        wsOpen' = false,
        syncStatus' = "revoked",
        serverCells' = serverCells,
        localCells' = localCells,
        localClock' = localClock,
        dirty' = dirty,
        highestLocalTextClock' = highestLocalTextClock,
        highestLocalDoneClock' = highestLocalDoneClock,
        everDeletedLocally' = everDeletedLocally,
        offlineRevokeCount' = if (dirty and not(revoked)) offlineRevokeCount + 1 else offlineRevokeCount,
      } else all {
        revoked' = false,
        wsOpen' = true,
        syncStatus' = "synced",
        serverCells' = merged,
        localCells' = merged,
        localClock' = max2(localClock, clockOf(merged)),
        dirty' = false,
        highestLocalTextClock' = bumpHighestText(highestLocalTextClock, merged),
        highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, merged),
        everDeletedLocally' = everDeletedLocally.union(deletedIds(merged)),
        offlineRevokeCount' = offlineRevokeCount,
      },
      serverClock' = serverClock,
      serverEpoch' = serverEpoch,
      clientEpoch' = clientEpoch,
      hasPendingImport' = hasPendingImport,
      pendingImportCells' = pendingImportCells,
      pendingImportEpoch' = pendingImportEpoch,
      lateImportPreservedCount' = lateImportPreservedCount,
      reauthorizedCount' = reauthorizedCount,
      remotePushCount' = remotePushCount,
    }
  }

  action rotateAccess: bool = all {
    serverEpoch < 3,
    serverEpoch' = serverEpoch + 1,
    if (wsOpen) all {
      wsOpen' = false,
      revoked' = true,
      syncStatus' = "revoked",
    } else all {
      wsOpen' = false,
      revoked' = revoked,
      syncStatus' = syncStatus,
    },
    serverCells' = serverCells,
    serverClock' = serverClock,
    localCells' = localCells,
    localClock' = localClock,
    clientEpoch' = clientEpoch,
    dirty' = dirty,
    online' = online,
    hasPendingImport' = hasPendingImport,
    pendingImportCells' = pendingImportCells,
    pendingImportEpoch' = pendingImportEpoch,
    highestLocalTextClock' = highestLocalTextClock,
    highestLocalDoneClock' = highestLocalDoneClock,
    everDeletedLocally' = everDeletedLocally,
    offlineRevokeCount' = offlineRevokeCount,
    lateImportPreservedCount' = lateImportPreservedCount,
    reauthorizedCount' = reauthorizedCount,
    remotePushCount' = remotePushCount,
  }

  action startImport: bool = all {
    not(hasPendingImport),
    hasPendingImport' = true,
    pendingImportCells' = serverCells,
    pendingImportEpoch' = serverEpoch,
    serverCells' = serverCells,
    serverClock' = serverClock,
    serverEpoch' = serverEpoch,
    localCells' = localCells,
    localClock' = localClock,
    clientEpoch' = clientEpoch,
    dirty' = dirty,
    revoked' = revoked,
    online' = online,
    wsOpen' = wsOpen,
    syncStatus' = syncStatus,
    highestLocalTextClock' = highestLocalTextClock,
    highestLocalDoneClock' = highestLocalDoneClock,
    everDeletedLocally' = everDeletedLocally,
    offlineRevokeCount' = offlineRevokeCount,
    lateImportPreservedCount' = lateImportPreservedCount,
    reauthorizedCount' = reauthorizedCount,
    remotePushCount' = remotePushCount,
  }

  action finishImport: bool = {
    val importedMerged = mergeLists(localCells, pendingImportCells)
    val importPreservedLocal = importedMerged != pendingImportCells
    val afterImportClock = max2(localClock, clockOf(importedMerged))
    val finalMerged = mergeLists(importedMerged, serverCells)
    val staleImportEpoch = pendingImportEpoch < serverEpoch
    all {
      hasPendingImport,
      hasPendingImport' = false,
      clientEpoch' = pendingImportEpoch,
      lateImportPreservedCount' =
        if (importPreservedLocal) lateImportPreservedCount + 1 else lateImportPreservedCount,
      if (online) (
        if (staleImportEpoch) all {
          serverCells' = serverCells,
          localCells' = importedMerged,
          localClock' = afterImportClock,
          dirty' = importPreservedLocal,
          revoked' = true,
          wsOpen' = false,
          syncStatus' = "revoked",
          highestLocalTextClock' = bumpHighestText(highestLocalTextClock, importedMerged),
          highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, importedMerged),
          everDeletedLocally' = everDeletedLocally.union(deletedIds(importedMerged)),
          reauthorizedCount' = reauthorizedCount,
        } else all {
          serverCells' = finalMerged,
          localCells' = finalMerged,
          localClock' = max2(afterImportClock, clockOf(finalMerged)),
          dirty' = false,
          revoked' = false,
          wsOpen' = true,
          syncStatus' = "synced",
          highestLocalTextClock' = bumpHighestText(highestLocalTextClock, finalMerged),
          highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, finalMerged),
          everDeletedLocally' = everDeletedLocally.union(deletedIds(finalMerged)),
          reauthorizedCount' = if (revoked) reauthorizedCount + 1 else reauthorizedCount,
        }
      ) else all {
        serverCells' = serverCells,
        localCells' = importedMerged,
        localClock' = afterImportClock,
        dirty' = importPreservedLocal,
        revoked' = false,
        wsOpen' = false,
        syncStatus' = "offline",
        highestLocalTextClock' = bumpHighestText(highestLocalTextClock, importedMerged),
        highestLocalDoneClock' = bumpHighestDone(highestLocalDoneClock, importedMerged),
        everDeletedLocally' = everDeletedLocally.union(deletedIds(importedMerged)),
        reauthorizedCount' = reauthorizedCount,
      },
      serverClock' = serverClock,
      serverEpoch' = serverEpoch,
      online' = online,
      pendingImportCells' = pendingImportCells,
      pendingImportEpoch' = pendingImportEpoch,
      offlineRevokeCount' = offlineRevokeCount,
      remotePushCount' = remotePushCount,
    }
  }

  action step = any {
    { nondet i = Set(1, 2).oneOf(); nondet text = Set("Milk", "Bread").oneOf(); localRename(i, text) },
    { nondet i = Set(1, 2).oneOf(); localRemove(i) },
    { nondet i = Set(1, 2).oneOf(); nondet text = Set("Tea", "Eggs").oneOf(); remoteEdit(i, text) },
    serverPush,
    goOffline,
    goOnline,
    rotateAccess,
    startImport,
    finishImport,
  }

  // ── Safety Invariants ────────────────────────────────────────

  // 1. LemmaScript contract conformance on mergeCellDet
  val CoreContractsHoldInv =
    0.to(2).forall(i =>
      mergeCell_requires(localCells[i], serverCells[i]) and
      mergeCell_ensures(localCells[i], serverCells[i], mergeCellDet(localCells[i], serverCells[i]))
    )

  // 2. No lost local edits (including across late imports & revocations)
  val NoLostEditsInv =
    0.to(2).forall(i =>
      localCells[i].textClock >= highestLocalTextClock[i] and
      localCells[i].doneClock >= highestLocalDoneClock[i]
    ) and
    everDeletedLocally.subseteq(deletedIds(localCells))

  // 3. Access-epoch fencing: stale epoch can NEVER hold an open WS
  val RevokedFencedInv =
    (wsOpen implies (online and not(revoked) and clientEpoch == serverEpoch)) and
    (revoked implies (not(wsOpen) and (online implies syncStatus == "revoked")))

  // 4. No stuck "saving" loop: settled open WS is never dirty and never stuck saving
  val NoStuckSavingInv =
    wsOpen implies (not(dirty) and syncStatus == "synced")

  // 5. Title protection & epoch bounds
  val TitleAndEpochInv =
    not(localCells[0].deleted) and
    not(localCells[0].done) and
    not(serverCells[0].deleted) and
    not(serverCells[0].done) and
    serverEpoch >= 1 and
    clientEpoch >= 1 and
    clientEpoch <= serverEpoch

  val SyncSafety =
    CoreContractsHoldInv and
    NoLostEditsInv and
    RevokedFencedInv and
    NoStuckSavingInv and
    TitleAndEpochInv

  // ── Non-Vacuity Witnesses ────────────────────────────────────

  val offlineRevokeWitness = offlineRevokeCount >= 1
  val lateImportPreservedWitness = lateImportPreservedCount >= 1
  val reauthorizedWitness = reauthorizedCount >= 1
  val remotePushWitness = remotePushCount >= 1

  // ── Deterministic Protocol Tests ─────────────────────────────

  run offlineEditRevokedPreservedTest = {
    init
      .then(goOffline)
      .then(localRename(1, "Milk"))
      .then(rotateAccess)
      .then(goOnline)
      .expect(revoked and syncStatus == "revoked" and localCells[1].text == "Milk" and not(wsOpen))
  }

  run lateImportPreservesConcurrentEditTest = {
    init
      .then(goOffline)
      .then(startImport)
      .then(localRename(1, "Bread"))
      .then(finishImport)
      .expect(localCells[1].text == "Bread" and dirty and lateImportPreservedCount == 1)
      .then(goOnline)
      .expect(serverCells[1].text == "Bread" and not(dirty) and syncStatus == "synced")
  }

  run reauthorizeAfterRevokeConvergesTest = {
    init
      .then(goOffline)
      .then(localRename(2, "Milk"))
      .then(rotateAccess)
      .then(goOnline)
      .expect(revoked)
      .then(startImport)
      .then(finishImport)
      .expect(not(revoked) and wsOpen and syncStatus == "synced" and serverCells[2].text == "Milk")
  }
}
