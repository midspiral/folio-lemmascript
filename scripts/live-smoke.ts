import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { applyLocal } from "../src/replica";
import { canonical, decodeCells, encode, secret } from "../src/wire";

const target=process.argv[2];
if(!target)throw new Error("Usage: npm run test:live -- https://your-worker.workers.dev");
const origin=new URL(target).origin;
const id=crypto.randomUUID(), owner=secret(),edit=secret(),nextEdit=secret();
const path=origin+"/api/lists/"+id;
const request=(method:string,suffix="",token=owner,body?:unknown)=>fetch(path+suffix,{
  method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Origin:origin},
  body:body===undefined?undefined:encode(body),
});
const sockets:WebSocket[]=[];
async function socket(token:string){
  const ws=new WebSocket(path.replace(/^http/,"ws")+"/socket",["folio-v1","auth."+token],{origin});
  sockets.push(ws);
  const queue:any[]=[];const waiters:((message:any)=>void)[]=[];
  ws.on("message",data=>{const message=JSON.parse(String(data));const next=waiters.shift();if(next)next(message);else queue.push(message);});
  const next=()=>queue.length?Promise.resolve(queue.shift()):new Promise<any>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error("WebSocket sync timed out")),10000);
    waiters.push(value=>{clearTimeout(timer);resolve(value);});
  });
  await new Promise<void>((resolve,reject)=>{ws.once("open",resolve);ws.once("error",reject);});
  assert.equal(ws.protocol,"folio-v1");
  ws.send(encode({type:"hello"}));assert.equal((await next()).type,"state");
  return {ws,next};
}
const base={deleted:false,done:false,textClock:1,textActor:9n,doneClock:1,doneActor:9n};
const item1="00000000000000000000000000000009:2",item2="00000000000000000000000000000009:3";
const cells=[{...base,id:"@title",text:"Deployment smoke test"},{...base,id:item1,text:"Passport"},{...base,id:item2,text:"Charger"}];
let created=false;
try{
  const home=await fetch(origin);
  assert.equal(home.status,200);
  const html=await home.text();
  assert.match(html,/<title>Folio/);
  const asset=html.match(/src="([^"]+\/assets\/[^"]+|\/assets\/[^"]+)"/)?.[1];
  assert.ok(asset,"Compiled app asset missing");
  assert.equal((await fetch(new URL(asset,origin))).status,200);
  assert.equal((await fetch(origin+"/list/"+id)).status,200);
  assert.match(await (await fetch(origin+"/sw.js")).text(),/folio-shell-/);
  assert.equal((await request("PUT","",owner,{cells,editToken:edit})).status,201);created=true;
  assert.equal((await request("GET","",edit)).status,200);
  assert.equal((await request("GET","",secret())).status,403);
  const a=await socket(edit),b=await socket(edit);
  let left={cells,clock:1,actor:1n},right={cells,clock:1,actor:2n};
  left=applyLocal(left,{kind:"check",id:item1,done:true});
  left=applyLocal(left,{kind:"remove",id:item2});
  right=applyLocal(right,{kind:"text",id:item1,text:"Passport and tickets"});
  right=applyLocal(right,{kind:"text",id:item2,text:"Stale offline charger edit"});
  a.ws.send(encode({type:"sync",cells:left.cells}));await a.next();await b.next();
  b.ws.send(encode({type:"sync",cells:right.cells}));
  const first=await a.next(), second=await b.next();
  assert.deepEqual(first,second);
  assert.equal(first.cells.find((c:any)=>c.id===item1).text,"Passport and tickets");
  assert.equal(first.cells.find((c:any)=>c.id===item1).done,true);
  assert.equal(first.cells.find((c:any)=>c.id===item2).deleted,true);
  b.ws.send(encode({type:"sync",cells:right.cells}));
  assert.deepEqual(await a.next(),first);await b.next();
  // Idle, then wake the existing WebSocket. This exercises the hibernation-compatible
  // path; Cloudflare does not expose an assertion that eviction actually occurred.
  await new Promise(resolve=>setTimeout(resolve,12000));
  a.ws.send(encode({type:"hello"}));assert.deepEqual(await a.next(),first);
  assert.equal((await request("POST","/rotate",edit,{editToken:nextEdit})).status,403);
  assert.equal((await request("POST","/rotate",owner,{editToken:nextEdit})).status,200);
  assert.equal((await a.next()).type,"revoked");assert.equal((await b.next()).type,"revoked");
  assert.equal((await request("GET","",edit)).status,403);
  const restored=await (await request("GET","",nextEdit)).json() as any;
  assert.equal(encode(canonical(decodeCells(restored.cells))),encode(canonical(decodeCells(first.cells))));
  const c=await socket(nextEdit);
  c.ws.send(encode({type:"hello"}));assert.equal((await c.next()).type,"state");
  console.log("Live smoke passed: assets, shared route, authenticated peers, concurrent edits, deletion, duplicate delivery, idle wake, link rotation, and reconnect.");
}finally{
  for(const ws of sockets)ws.terminate();
  if(created)assert.equal((await request("DELETE")).status,200,"Smoke list cleanup failed");
}
