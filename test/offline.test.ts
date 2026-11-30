import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
test("production service worker boots a shared route offline and excludes sync traffic",async()=>{
  const origin="https://folio.test";
  const events=new Map<string,Function>();
  const stores=new Map<string,Map<string,Response>>();
  const key=(r:any)=>new URL(typeof r==="string"?r:r.url,origin).href;
  let offline=false;
  const fetcher=async(r:any)=>{
    if(offline)throw new Error("Offline");
    const path=new URL(key(r)).pathname;
    try{return new Response(readFileSync("dist/client"+(path==="/" ? "/index.html":path)));}catch{return new Response("",{status:404});}
  };
  const open=async(name:string)=>{
    if(!stores.has(name))stores.set(name,new Map());
    const data=stores.get(name)!;
    return {put:async(r:any,v:Response)=>{data.set(key(r),v.clone());},addAll:async(paths:string[])=>{for(const p of paths){const response=await fetcher(p);assert.equal(response.status,200);data.set(key(p),response);}}};
  };
  const caches={
    open,keys:async()=>[...stores.keys()],delete:async(k:string)=>stores.delete(k),
    match:async(r:any)=>{for(const data of stores.values()){const value=data.get(key(r));if(value)return value.clone();}return undefined;}
  };
  const self={addEventListener:(name:string,fn:Function)=>events.set(name,fn),skipWaiting:async()=>{},clients:{claim:async()=>{}}};
  vm.runInNewContext(readFileSync("dist/client/sw.js","utf8"),{self,caches,fetch:fetcher,location:{origin},URL,Response,Set});
  let done:Promise<void>|undefined;
  events.get("install")!({waitUntil:(p:Promise<void>)=>{done=p;}});await done;
  events.get("activate")!({waitUntil:(p:Promise<void>)=>{done=p;}});await done;
  assert.ok([...stores.values()][0].size>=5);
  offline=true;
  let result:Promise<Response>|undefined;
  events.get("fetch")!({request:{url:origin+"/list/some-list",mode:"navigate",method:"GET"},respondWith:(p:Promise<Response>)=>{result=p;}});
  assert.match(await (await result!).text(),/Folio/);
  for(const url of [...stores.values()][0].keys()){
    if(!url.includes("/assets/"))continue;
    events.get("fetch")!({request:{url,mode:"cors",method:"GET"},respondWith:(p:Promise<Response>)=>{result=p;}});
    assert.equal((await result!).status,200);
  }
  result=undefined;
  events.get("fetch")!({request:{url:origin+"/api/lists/example",mode:"cors",method:"GET"},respondWith:(p:Promise<Response>)=>{result=p;}});
  assert.equal(result,undefined);
});
