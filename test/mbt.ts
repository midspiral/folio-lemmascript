import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { merge, type Cell } from "../src/core";
import { applyLocal, applyRemote } from "../src/replica";
function decode(v:any):any{
  if(v===null||typeof v!=="object")return v;
  if(Array.isArray(v))return v.map(decode);
  if("#bigint"in v)return Number(v["#bigint"]);
  if("#set"in v)return v["#set"].map(decode);
  if("#tup"in v)return v["#tup"].map(decode);
  return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)]));
}
function picks(raw:any){
  return Object.fromEntries(Object.entries(raw||{}).map(([k,v]:[string,any])=>[k,v?.tag==="Some"?decode(v.value):undefined]));
}
function normalized(v:any):any{
  if(typeof v==="bigint")return Number(v);
  if(Array.isArray(v)){
    const xs=v.map(normalized);
    if(xs.every(x=>typeof x!=="object"))return xs.sort((a,b)=>String(a).localeCompare(String(b)));
    if(xs.every(x=>x&&typeof x.id==="string"))return xs.sort((a,b)=>a.id.localeCompare(b.id));
    return xs;
  }
  if(v&&typeof v==="object")return Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalized(v[k])]));
  return v;
}
const initial=():Cell[]=>["a","b"].map(id=>({id,deleted:false,text:"Item",textClock:1,textActor:9n,done:false,doneClock:1,doneActor:9n}));
const union=<T>(...xs:T[][])=>[...new Set(xs.flat())];
const deletions=(xs:Cell[])=>xs.filter(c=>c.deleted).map(c=>c.id);
type Replica={cells:Cell[];durable:Cell[];clock:number;online:boolean;alive:boolean;removed:string[]};
type Packet={id:number;target:number;cells:Cell[]};
function driver(){
  let state:{replicas:Replica[];server:Cell[];messages:Packet[];delivered:number[];nextId:number;serverRemoved:string[];offlineEdit:boolean;recovered:boolean;duplicateDelivery:boolean};
  return {
    getState:()=>state,
    step(action:string,p:any){
      if(action==="init"){
        state={replicas:[0,1].map(()=>({cells:initial(),durable:initial(),clock:1,online:true,alive:true,removed:[]})),server:initial(),messages:[],delivered:[],nextId:0,serverRemoved:[],offlineEdit:false,recovered:false,duplicateDelivery:false};return;
      }
      const r=state.replicas[p.r];
      if(action==="rename"||action==="check"||action==="remove"){
        const id=r.cells[p.i].id;
        const change=action==="rename"?{kind:"text" as const,id,text:p.text}:action==="check"?{kind:"check" as const,id,done:!r.cells[p.i].done}:{kind:"remove" as const,id};
        const updated=applyLocal({cells:r.cells,clock:r.clock,actor:BigInt(p.r+1)},change);
        r.cells=updated.cells;r.durable=structuredClone(updated.cells);r.clock=updated.clock;
        if(action==="remove")r.removed=union(r.removed,[id]);
        state.offlineEdit ||= !r.online;
      }else if(action==="send"||action==="serverSend"){
        state.messages.push({id:state.nextId++,target:action==="send"?2:p.r,cells:structuredClone(action==="send"?r.cells:state.server)});
      }else if(action==="deliver"){
        const packet=state.messages[p.p];
        if(packet.target===2){state.server=merge(state.server,packet.cells);state.serverRemoved=union(state.serverRemoved,deletions(packet.cells));}
        else{
          const receiver=state.replicas[packet.target];
          const updated=applyRemote({cells:receiver.cells,clock:receiver.clock,actor:BigInt(packet.target+1)},packet.cells);
          receiver.cells=updated.cells;receiver.durable=structuredClone(updated.cells);receiver.clock=updated.clock;
          receiver.removed=union(receiver.removed,deletions(packet.cells));
        }
        state.duplicateDelivery ||= state.delivered.includes(packet.id);
        state.delivered=union(state.delivered,[packet.id]);
      }else if(action==="drop"){state.messages.splice(p.p,1);}
      else if(action==="network"){r.online=!r.online;}
      else if(action==="crash"){r.cells=initial();r.alive=false;}
      else if(action==="recover"){r.cells=structuredClone(r.durable);r.alive=true;state.recovered=true;}
      else if(action==="syncAll"){
        const result=merge(state.server,merge(state.replicas[0].cells,state.replicas[1].cells));
        const removed=union(state.serverRemoved,...state.replicas.map(r=>r.removed));
        state.server=result;state.serverRemoved=removed;
        state.replicas.forEach((replica,i)=>{
          const updated=applyRemote({cells:replica.cells,clock:replica.clock,actor:BigInt(i+1)},result);
          replica.cells=updated.cells;replica.durable=structuredClone(updated.cells);replica.clock=updated.clock;replica.removed=removed;
        });
      }else throw new Error("Unknown model action: "+action);
    }
  };
}
const dir=mkdtempSync(join(tmpdir(),"folio-mbt-"));
try{
  execFileSync("quint",["run","specs/folio.qnt","--backend=typescript","--mbt","--invariant=Safety","--n-traces=60","--max-samples=60","--max-steps=30","--seed=0xf0110","--out-itf="+join(dir,"trace_{seq}.itf.json"),"--verbosity=0"],{stdio:"pipe"});
  const files=readdirSync(dir).filter(f=>f.endsWith(".itf.json"));
  const counts:Record<string,number>={};let steps=0;
  for(const file of files){
    const trace=JSON.parse(readFileSync(join(dir,file),"utf8"));const runtime=driver();
    for(const [i,raw] of trace.states.entries()){
      const action=raw["mbt::actionTaken"];runtime.step(action,picks(raw["mbt::nondetPicks"]));
      const decoded=decode(raw);
      const expected=decoded.state||decoded["folio::state"];
      assert.deepEqual(normalized(runtime.getState()),normalized(expected),file+" step "+i+" "+action);
      counts[action]=(counts[action]||0)+1;steps++;
    }
  }
  for(const action of ["rename","check","remove","send","serverSend","deliver","drop","network","crash","recover","syncAll"])assert.ok(counts[action]>0,"No coverage: "+action);
  const report={traces:files.length,steps,actions:counts};
  mkdirSync("artifacts",{recursive:true});writeFileSync("artifacts/mbt.json",JSON.stringify(report,null,2));
  console.log("Model-based conformance:",JSON.stringify(report));
}finally{rmSync(dir,{recursive:true,force:true});}
