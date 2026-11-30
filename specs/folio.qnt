module folio {
  import core_contracts.* from "../src/core.contracts"

  type Replica = { cells: List[Cell], durable: List[Cell], clock: int, online: bool, alive: bool, removed: Set[str] }
  type Packet = { id: int, target: int, cells: List[Cell] }
  type World = { replicas: List[Replica], server: List[Cell], messages: List[Packet], delivered: Set[int], nextId: int, serverRemoved: Set[str], offlineEdit: bool, recovered: bool, duplicateDelivery: bool }
  var state: World

  pure def initialCell(id: str): Cell = { id: id, deleted: false, text: "Item", textClock: 1, textActor: 9, done: false, doneClock: 1, doneActor: 9 }
  pure val initial = [initialCell("a"), initialCell("b")]
  pure def max2(a:int,b:int):int = if(a>b) a else b
  pure def clockOf(xs: List[Cell]): int = xs.foldl(0, (n,c) => max2(n,max2(c.textClock,c.doneClock)))
  pure def deletions(xs: List[Cell]): Set[str] = xs.indices().filter(i => xs[i].deleted).map(i => xs[i].id)

  // Broad finite result domain: includes wrong item IDs, both deletion values,
  // all register-pair combinations, AND independent single-field deviations for
  // every text/done payload, clock, and actor field (<= 24 candidates, 10x faster
  // than a full 2^8 Cartesian product while still exposing every single-clause
  // omission in `mergeCell_ensures`).
  pure def candidates(a: Cell, b: Cell): Set[Cell] = {
    val bundled = Set("a", "b").map(id =>
      Set(a, b).map(t =>
        Set(a, b).map(d =>
          Set(false, true).map(deleted =>
            { id: id, deleted: deleted, text: t.text, textClock: t.textClock, textActor: t.textActor,
              done: d.done, doneClock: d.doneClock, doneActor: d.doneActor }
          )
        ).flatten()
      ).flatten()
    ).flatten()
    val base = bundled.filter(res => mergeCell_ensures(a, b, res))
    val unbundled = Set(a, b).map(t =>
      Set(a, b).map(d => {
        val c = { id: a.id, deleted: a.deleted or b.deleted,
          text: t.text, textClock: t.textClock, textActor: t.textActor,
          done: d.done, doneClock: d.doneClock, doneActor: d.doneActor }
        Set(
          { ...c, text: a.text }, { ...c, text: b.text },
          { ...c, textClock: a.textClock }, { ...c, textClock: b.textClock },
          { ...c, textActor: a.textActor }, { ...c, textActor: b.textActor },
          { ...c, done: a.done }, { ...c, done: b.done },
          { ...c, doneClock: a.doneClock }, { ...c, doneClock: b.doneClock },
          { ...c, doneActor: a.doneActor }, { ...c, doneActor: b.doneActor }
        )
      }).flatten()
    ).flatten().filter(res => mergeCell_ensures(a, b, res))
    base.union(unbundled)
  }

  pure def merged(a: List[Cell],b: List[Cell]): Set[List[Cell]] =
    candidates(a[0],b[0]).map(x => candidates(a[1],b[1]).map(y => [x,y])).flatten()

  action init = state' = {
    replicas: [0,1].foldl([], (acc,_r) => acc.append({ cells: initial, durable: initial, clock: 1, online: true, alive: true, removed: Set() })),
    server: initial, messages: [], delivered: Set(), nextId: 0, serverRemoved: Set(),
    offlineEdit: false, recovered: false, duplicateDelivery: false
  }

  action rename = {
    nondet r = 0.to(1).oneOf()
    nondet i = 0.to(1).oneOf()
    nondet text = Set("Tea","Coffee").oneOf()
    val old = state.replicas[r]
    val n = old.clock + 1
    val cell = changeText(old.cells[i],text,n,r+1)
    val updated = old.cells.replaceAt(i,cell)
    all {
      old.alive, not(old.cells[i].deleted), old.clock < 7,
      state' = { ...state, replicas: state.replicas.replaceAt(r,{ ...old,cells:updated,durable:updated,clock:n }), offlineEdit: state.offlineEdit or not(old.online) }
    }
  }
  action check = {
    nondet r = 0.to(1).oneOf()
    nondet i = 0.to(1).oneOf()
    val old = state.replicas[r]
    val n = old.clock + 1
    val cell = changeDone(old.cells[i],not(old.cells[i].done),n,r+1)
    val updated = old.cells.replaceAt(i,cell)
    all {
      old.alive, not(old.cells[i].deleted), old.clock < 7,
      state' = { ...state, replicas: state.replicas.replaceAt(r,{ ...old,cells:updated,durable:updated,clock:n }), offlineEdit: state.offlineEdit or not(old.online) }
    }
  }
  action remove = {
    nondet r = 0.to(1).oneOf()
    nondet i = 0.to(1).oneOf()
    val old = state.replicas[r]
    val updated = old.cells.replaceAt(i,deleteCell(old.cells[i]))
    all {
      old.alive, not(old.cells[i].deleted), old.clock < 7,
      state' = { ...state, replicas: state.replicas.replaceAt(r,{ ...old,cells:updated,durable:updated,clock:old.clock+1,removed:old.removed.union(Set(old.cells[i].id)) }), offlineEdit: state.offlineEdit or not(old.online) }
    }
  }
  action send = {
    nondet r = 0.to(1).oneOf()
    val old = state.replicas[r]
    all {
      old.alive, old.online, state.messages.length()<6,
      state' = { ...state,messages:state.messages.append({id:state.nextId,target:2,cells:old.cells}),nextId:state.nextId+1 }
    }
  }
  action serverSend = {
    nondet r = 0.to(1).oneOf()
    all {
      state.messages.length()<6,
      state' = { ...state,messages:state.messages.append({id:state.nextId,target:r,cells:state.server}),nextId:state.nextId+1 }
    }
  }
  action deliver = {
    nondet p = state.messages.indices().oneOf()
    val packet = state.messages[p]
    if (packet.target==2) {
      nondet result = merged(state.server,packet.cells).oneOf()
      state' = { ...state,server:result,serverRemoved:state.serverRemoved.union(deletions(packet.cells)),delivered:state.delivered.union(Set(packet.id)),duplicateDelivery:state.duplicateDelivery or state.delivered.contains(packet.id) }
    } else {
      val r = packet.target
      val old = state.replicas[r]
      nondet result = merged(old.cells,packet.cells).oneOf()
      all {
        old.alive,old.online,
        state' = { ...state,replicas:state.replicas.replaceAt(r,{ ...old,cells:result,durable:result,clock:max2(old.clock,clockOf(result)),removed:old.removed.union(deletions(packet.cells)) }),delivered:state.delivered.union(Set(packet.id)),duplicateDelivery:state.duplicateDelivery or state.delivered.contains(packet.id) }
      }
    }
  }
  action drop = {
    nondet p = state.messages.indices().oneOf()
    state' = { ...state,messages:state.messages.slice(0,p).concat(state.messages.slice(p+1,state.messages.length())) }
  }
  action network = {
    nondet r = 0.to(1).oneOf()
    val old = state.replicas[r]
    state' = { ...state,replicas:state.replicas.replaceAt(r,{ ...old,online:not(old.online) }) }
  }
  action crash = {
    nondet r = 0.to(1).oneOf()
    val old = state.replicas[r]
    all { old.alive,state' = { ...state,replicas:state.replicas.replaceAt(r,{ ...old,cells:initial,alive:false }) } }
  }
  action recover = {
    nondet r = 0.to(1).oneOf()
    val old = state.replicas[r]
    all { not(old.alive),state' = { ...state,replicas:state.replicas.replaceAt(r,{ ...old,cells:old.durable,alive:true }),recovered:true } }
  }
  action syncAll = {
    nondet combined = merged(state.replicas[0].cells,state.replicas[1].cells).oneOf()
    nondet result = merged(state.server,combined).oneOf()
    val removed = state.serverRemoved.union(state.replicas[0].removed).union(state.replicas[1].removed)
    all {
      state.replicas.indices().forall(i => state.replicas[i].alive and state.replicas[i].online),
      state' = { ...state,server:result,serverRemoved:removed,replicas:state.replicas.foldl([], (acc,r) => acc.append({ ...r,cells:result,durable:result,clock:max2(r.clock,clockOf(result)),removed:removed })) }
    }
  }
  action step = any { rename,check,remove,send,serverSend,deliver,drop,network,crash,recover,syncAll }
  val pool = Set(state.server,state.replicas[0].durable,state.replicas[1].durable).union(state.messages.indices().map(i => state.messages[i].cells))
  val ContractDomain = pool.forall(a => pool.forall(b => 0.to(1).forall(i =>
    mergeCell_requires(a[i],b[i]) and compatible(a[i],b[i]) and candidates(a[i],b[i]).size()>0)))
  val Safety = ContractDomain
    and state.server[0].id == "a" and state.server[1].id == "b"
    and state.serverRemoved.subseteq(deletions(state.server))
    and state.replicas.indices().forall(i => {
      val r = state.replicas[i]
      r.durable[0].id == "a" and r.durable[1].id == "b"
      and r.removed.subseteq(deletions(r.durable))
      and r.clock >= clockOf(r.durable)
      and (r.alive implies r.cells == r.durable)})
  val offlineEdit = state.offlineEdit
  val recovered = state.recovered
  val duplicateDelivery = state.duplicateDelivery
}
