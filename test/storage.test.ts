import "fake-indexeddb/auto";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as store from "../src/storage";
import { applyLocal } from "../src/replica";
import { MAX_CLOCK } from "../src/wire";
after(()=>{store.closeStorage();});
test("durable edits use unique stamps across concurrent tabs and reload",async()=>{
  const list=await store.create("Groceries");
  await Promise.all(Array.from({length:12},(_,i)=>store.edit(list.id,{kind:"add",text:"Item "+i})));
  const saved=(await store.load(list.id))!;
  assert.equal(saved.cells.length,13);
  assert.equal(new Set(saved.cells.map(c=>c.textClock+":"+c.textActor)).size,13);
  const pending=saved.cells.find(c=>c.id!=="@title")!;
  await store.edit(list.id,{kind:"remove",id:pending.id});
  const stale=applyLocal({cells:saved.cells,clock:100,actor:2n},{kind:"text",id:pending.id,text:"Late edit"});
  await store.receive(list.id,stale.cells);
  assert.equal((await store.load(list.id))!.cells.find(c=>c.id===pending.id)!.deleted,true);
  store.closeStorage();
  const reloaded=(await store.load(list.id))!;
  assert.equal(reloaded.cells.find(c=>c.id===pending.id)!.deleted,true);
  await store.edit(list.id,{kind:"add",text:"After reload"});
  assert.ok((await store.load(list.id))!.cells.at(-1)!.textClock>100);
});
test("fresh copies use new list and item identities; title remains protected",async()=>{
  const original=await store.create("Trip",["Passport","Charger"]);
  const copy=await store.create("Trip again",original.cells.filter(c=>c.id!=="@title").map(c=>c.text));
  assert.notEqual(copy.id,original.id);
  assert.ok(copy.cells.filter(c=>c.id!=="@title").every(c=>!original.cells.some(o=>o.id===c.id)));
  await store.edit(copy.id,{kind:"remove",id:"@title"});
  assert.equal((await store.load(copy.id))!.cells[0].deleted,false);
});

test("late shared-link imports preserve edits already saved by another tab",async()=>{
  const list=await store.create("Shared",["Original"]);
  const stale=structuredClone(list);
  await store.edit(list.id,{kind:"add",text:"Saved while import was in flight"});
  await store.importShared({...stale,ownerToken:undefined,dirty:false,pendingCreate:false});
  const saved=(await store.load(list.id))!;
  assert.equal(saved.cells.length,3);
  assert.equal(saved.ownerToken,list.ownerToken);
  assert.equal(saved.dirty,true);
});

test("clock exhaustion preserves the old list and permits a fresh identity",async()=>{
  const list=await store.create("Clock boundary",["Keep me"]);
  await store.receive(list.id,list.cells.map(c=>({...c,textClock:MAX_CLOCK,doneClock:MAX_CLOCK})));
  await assert.rejects(store.edit(list.id,{kind:"add",text:"Cannot safely stamp this"}),/clock exhausted/);
  const copy=await store.create("Fresh run",["Keep me"]);
  assert.ok(copy.cells.every(c=>c.textClock<MAX_CLOCK));
  assert.notEqual(copy.cells[0].textActor,list.cells[0].textActor);
  assert.equal((await store.load(list.id))!.cells.length,2);
});
