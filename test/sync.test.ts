import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as store from "../src/storage";
import { Sync } from "../src/sync";
import { decodeCells, encode } from "../src/wire";

test("browser sync shell reconnects once, uploads offline edits, and detects revoked access",async()=>{
  const originals=new Map(["window","navigator","location","WebSocket","fetch"].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const network={onLine:false},events=new EventTarget();
  const list=await store.create("Travel",["Passport"]);
  await store.updateAccess(list.id,{pendingCreate:false});
  let remote=list.cells, revoked=false, gets=0;
  let release:(()=>void)|undefined;
  const sockets:FakeSocket[]=[];
  class FakeSocket{
    static OPEN=1;static CONNECTING=0;static CLOSED=3;
    readyState=0;onopen?:()=>void;onmessage?:(e:{data:string})=>void;onclose?:(e:{code:number})=>void;onerror?:()=>void;
    constructor(_url:URL,public protocols:string[]){
      sockets.push(this);
      queueMicrotask(()=>{if(this.readyState!==0)return;this.readyState=1;this.onopen?.();});
    }
    send(data:string){
      const msg=JSON.parse(data);
      if(msg.type==="sync")remote=decodeCells(msg.cells);
      queueMicrotask(()=>this.onmessage?.({data:encode({type:"state",cells:remote})}));
    }
    close(){if(this.readyState===3)return;this.readyState=3;this.onclose?.({code:1000});}
  }
  const install=(k:string,value:unknown)=>Object.defineProperty(globalThis,k,{value,configurable:true,writable:true});
  install("window",events);install("navigator",network);install("location",new URL("https://folio.test/"));
  install("WebSocket",FakeSocket);
  install("fetch",async()=>{
    gets++;
    if(gets===1)await new Promise<void>(resolve=>{release=resolve;});
    return new Response(encode(revoked?{error:"Revoked"}:{cells:remote}),{status:revoked?403:200});
  });
  const statuses:string[]=[];
  const sync=new Sync(list.id,state=>statuses.push(state));
  async function until(condition:()=>boolean){
    const end=Date.now()+4000;
    while(!condition()){if(Date.now()>end)throw new Error("Sync condition timed out: "+statuses.slice(-20).join(", "));await new Promise(r=>setTimeout(r,5));}
  }
  try{
    sync.start();assert.equal(statuses.at(-1),"offline");
    await store.edit(list.id,{kind:"add",text:"Offline addition"});
    network.onLine=true;events.dispatchEvent(new Event("online"));
    await until(()=>gets===1);
    events.dispatchEvent(new Event("online"));
    release!();
    await until(()=>statuses.at(-1)==="synced");
    assert.equal(gets,1);assert.equal(sockets.length,1);
    assert.ok(remote.some(c=>c.text==="Offline addition"));
    assert.equal((await store.load(list.id))!.dirty,false);
    assert.ok(sockets[0].protocols.includes("auth."+list.ownerToken));
    network.onLine=false;events.dispatchEvent(new Event("offline"));
    await store.edit(list.id,{kind:"add",text:"Another offline edit"});
    revoked=true;network.onLine=true;events.dispatchEvent(new Event("online"));
    await until(()=>statuses.at(-1)==="revoked");
    assert.equal((await store.load(list.id))!.revoked,true);
    assert.ok((await store.load(list.id))!.cells.some(c=>c.text==="Another offline edit"));
    assert.equal(sockets.length,1);
  }finally{
    sync.stop();store.closeStorage();
    for(const [k,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,k,descriptor);else Reflect.deleteProperty(globalThis,k);}
  }
});
