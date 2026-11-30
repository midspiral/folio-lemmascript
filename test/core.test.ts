import { test } from "node:test";
import assert from "node:assert/strict";
import { merge, mergeCell, compatible, type Cell } from "../src/core";
import { canonical, decodeCells, encode } from "../src/wire";
import { applyLocal, applyRemote } from "../src/replica";
const cell=(id="00000000000000000000000000000009:1"):Cell=>({id,deleted:false,text:"Tea",textClock:1,textActor:9n,done:false,doneClock:1,doneActor:9n});
test("offline rename and completion preserve both independent changes",()=>{
  const initial=[cell()];
  const a=applyLocal({cells:initial,clock:1,actor:1n},{kind:"text",id:initial[0].id,text:"Green tea"});
  const b=applyLocal({cells:initial,clock:1,actor:2n},{kind:"check",id:initial[0].id,done:true});
  const result=merge(a.cells,b.cells);
  assert.equal(result[0].text,"Green tea");assert.equal(result[0].done,true);
  assert.deepEqual(canonical(merge(a.cells,b.cells)),canonical(merge(b.cells,a.cells)));
});
test("deletion survives stale snapshots, duplicates, and later edits",()=>{
  const c=cell(), deleted={...c,deleted:true};
  const stale={...c,text:"Changed offline",textClock:50,textActor:2n};
  assert.equal(merge([deleted],[stale])[0].deleted,true);
  assert.deepEqual(merge([deleted],[c,c,c]),[deleted]);
});
test("wire encoding preserves 128-bit actor identities and rejects invalid data",()=>{
  const a={...cell(),textActor:(1n<<127n)+123n};
  assert.deepEqual(decodeCells(JSON.parse(encode([a]))),[a]);
  assert.throws(()=>decodeCells([{...a,textClock:NaN}]));
  assert.throws(()=>decodeCells([a,a]));
});
test("same-stamp conflicting payloads are rejected by the production sync boundary",()=>{
  const a=cell(),b={...a,text:"Forged"};
  assert.equal(compatible(a,b),false);
  assert.throws(()=>applyRemote({cells:[a],clock:1,actor:1n},[b]),/Conflicting edit/);
});
test("merge algebra for generated independent histories, including empty and disjoint lists",()=>{
  for(let run=0;run<80;run++){
    const initial=Array.from({length:run%9},(_,i)=>cell("00000000000000000000000000000009:"+(i+1)));
    const histories=[1n,2n,3n].map(actor=>{
      let r={cells:initial,clock:1,actor};
      for(let step=0;step<7&&initial.length;step++){
        const id=initial[(run+step*3+Number(actor))%initial.length].id;
        r=applyLocal(r,step%3===0?{kind:"text",id,text:"Item "+step+" "+actor}:step%3===1?{kind:"check",id,done:step%2===0}:{kind:"remove",id});
      }
      return r.cells;
    });
    const [a,b,c]=histories;
    assert.deepEqual(canonical(merge(a,a)),canonical(a));
    assert.deepEqual(canonical(merge(a,b)),canonical(merge(b,a)));
    assert.deepEqual(canonical(merge(merge(a,b),c)),canonical(merge(a,merge(b,c))));
  }
});
