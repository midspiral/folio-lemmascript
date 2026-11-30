import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions, type WebSocket } from "miniflare";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "../src/wire";

test("real Worker: authorization, concurrent snapshots, revocation, and durable restart",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"folio-worker-"));
  const make=()=>new Miniflare({...convertV4MiniflareOptions({name:"folio-test",modules:true,scriptPath:"dist/worker/index.js",compatibilityDate:"2026-11-27",durableObjects:{LISTS:{className:"ListSync",useSQLite:true}},durableObjectsPersist:dir}),resourcePersistencePath:dir});
  let mf=make();
  const id=crypto.randomUUID(), owner="a".repeat(64),edit="b".repeat(64),nextEdit="c".repeat(64);
  const base={id:"00000000000000000000000000000009:1",deleted:false,text:"Tea",textClock:1,textActor:9n,done:false,doneClock:1,doneActor:9n};
  const cells=[{...base,id:"@title",text:"Groceries"},base];
  const request=(method:string,suffix="",token=owner,body?:unknown)=>mf.dispatchFetch("http://folio.test/api/lists/"+id+suffix,{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body===undefined?undefined:encode(body)});
  const sockets:WebSocket[]=[];
  async function socket(token:string){
    const response=await mf.dispatchFetch("http://folio.test/api/lists/"+id+"/socket",{headers:{Upgrade:"websocket","Sec-WebSocket-Protocol":"folio-v1, auth."+token}});
    assert.equal(response.status,101);
    const ws=response.webSocket!;ws.accept();sockets.push(ws);
    const queue:any[]=[];const waiters:((v:any)=>void)[]=[];
    ws.addEventListener("message",event=>{const message=JSON.parse(String(event.data));const resolve=waiters.shift();if(resolve)resolve(message);else queue.push(message);});
    const next=()=>queue.length?Promise.resolve(queue.shift()):new Promise<any>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error("Timed out waiting for sync")),5000);
      waiters.push(v=>{clearTimeout(timeout);resolve(v);});
    });
    ws.send(encode({type:"hello"}));const first=await next();assert.equal(first.type,"state");
    return {ws,next,queue};
  }
  try{
    assert.equal((await request("PUT","",owner,{cells,editToken:edit})).status,201);
    assert.equal((await request("GET","","d".repeat(64))).status,403);
    assert.equal((await request("PUT","",owner,{cells,editToken:edit})).status,200);
    assert.equal((await mf.dispatchFetch("http://folio.test/api/lists/"+id+"/socket",{headers:{Upgrade:"websocket"}})).status,403);
    const a=await socket(edit),b=await socket(edit);
    a.ws.send(encode({type:"sync",cells:[cells[0],{...base,deleted:true}]}));
    assert.equal((await a.next()).cells[1].deleted,true);await b.next();
    b.ws.send(encode({type:"sync",cells:[cells[0],{...base,text:"Old offline edit",textClock:2,textActor:2n}]}));
    assert.equal((await a.next()).cells[1].deleted,true);
    assert.equal((await b.next()).cells[1].text,"Old offline edit");
    assert.equal((await request("POST","/rotate",edit,{editToken:nextEdit})).status,403);
    assert.equal((await request("POST","/rotate",owner,{editToken:nextEdit})).status,200);
    assert.equal((await a.next()).type,"revoked");
    assert.equal((await request("GET","",edit)).status,403);
    for(const ws of sockets)try{ws.close();}catch{}
    await mf.dispose();mf=make();
    const saved=await (await request("GET","",nextEdit)).json() as any;
    assert.ok(saved.cells,JSON.stringify(saved));assert.equal(saved.cells[1].deleted,true);assert.equal(saved.cells[1].text,"Old offline edit");
    assert.equal((await request("DELETE")).status,200);
    assert.equal((await request("GET","",nextEdit)).status,403);
    assert.equal((await request("PUT","",owner,{cells,editToken:edit})).status,409);
  }finally{for(const ws of sockets)try{ws.close();}catch{}await mf.dispose();rmSync(dir,{recursive:true,force:true});}
});
