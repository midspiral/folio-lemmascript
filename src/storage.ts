import { type Cell } from "./core";
import { applyLocal, applyRemote, type Edit } from "./replica";
export type { Edit } from "./replica";
import { canonical, encode, freshReplica, maxClock, MAX_CLOCK, secret, TITLE_ID } from "./wire";
export interface LocalList {
  id:string; cells:Cell[]; editToken:string; ownerToken?:string;
  pendingCreate:boolean; dirty:boolean; opened:number; revoked?:boolean;
}
interface Identity { actor: bigint; clock:number }
let connection: Promise<IDBDatabase> | undefined;
const listeners = new Set<()=>void>();
let channel:BroadcastChannel|undefined;
function connectChannel(){if(!channel && typeof window!=="undefined" && typeof BroadcastChannel!=="undefined"){channel=new BroadcastChannel("folio-changes");channel.addEventListener("message",()=>listeners.forEach(fn=>fn()));}}
function notify() { listeners.forEach(fn=>fn()); channel?.postMessage("changed"); }
export const subscribe=(fn:()=>void)=>{listeners.add(fn); return ()=>{listeners.delete(fn);};};
export function database(): Promise<IDBDatabase> {
  connectChannel();
  if (!connection) connection=new Promise((resolve,reject)=>{
    const open=indexedDB.open("folio",1);
    open.onupgradeneeded=()=>{open.result.createObjectStore("lists",{keyPath:"id"});open.result.createObjectStore("meta");};
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>{connection=undefined;reject(open.error);};
  });
  return connection;
}
const req=<T>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const complete=(tx:IDBTransaction)=>new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Save interrupted."));});
export async function lists():Promise<LocalList[]> {
  const db=await database();
  return (await req(db.transaction("lists").objectStore("lists").getAll()) as LocalList[]).sort((a,b)=>b.opened-a.opened);
}
export async function load(id:string):Promise<LocalList|undefined> {
  const db=await database();return req(db.transaction("lists").objectStore("lists").get(id));
}
export async function save(list:LocalList) {
  const db=await database();const tx=db.transaction("lists","readwrite");const done=complete(tx);
  tx.objectStore("lists").put(list);await done;notify();
}
export async function forget(id:string) {
  const db=await database();const tx=db.transaction("lists","readwrite");const done=complete(tx);
  tx.objectStore("lists").delete(id);await done;notify();
}
async function transaction(id:string, action:(list:LocalList|undefined, who:Identity)=>LocalList):Promise<LocalList> {
  const db=await database();const tx=db.transaction(["lists","meta"],"readwrite");const finished=complete(tx);
  // Attach rejection handling before an intentional abort.
  finished.catch(()=>{});
  try {
    const [old,stored]=await Promise.all([req(tx.objectStore("lists").get(id)),req(tx.objectStore("meta").get("identity"))]);
    const who:Identity=stored||{actor:freshReplica(),clock:0};
    who.clock=Math.max(who.clock,maxClock(old?.cells||[]));
    const result=action(old,who);
    tx.objectStore("lists").put(result);
    tx.objectStore("meta").put(who,"identity");
    await finished;notify();return result;
  } catch(e) {try{tx.abort();}catch{}throw e;}
}
function next(who:Identity) {
  if (who.clock>=MAX_CLOCK) {who.actor=freshReplica();who.clock=0;}
  return ++who.clock;
}
function makeCell(id:string,text:string,who:Identity,clock:number):Cell {
  return {id,text,deleted:false,done:false,textClock:clock,textActor:who.actor,doneClock:clock,doneActor:who.actor};
}
export async function create(title:string,items:string[]=[]):Promise<LocalList> {
  const id=crypto.randomUUID();
  return transaction(id,(_,who)=>{
    const cells=[makeCell(TITLE_ID,title.trim().slice(0,120)||"Untitled list",who,next(who))];
    for(const text of items){const n=next(who);cells.push(makeCell(who.actor.toString(16).padStart(32,"0")+":"+n,text,who,n));}
    return {id,cells,editToken:secret(),ownerToken:secret(),pendingCreate:true,dirty:true,opened:Date.now()};
  });
}
export async function edit(id:string,action:Edit):Promise<LocalList> {
  return transaction(id,(list,who)=>{
    if(!list)throw new Error("List not found.");
    if(list.revoked)throw new Error("Sharing access changed. Make your own copy to keep editing.");
    const result=applyLocal({cells:list.cells,clock:who.clock,actor:who.actor},action);
    who.clock=result.clock;
    return {...list,cells:result.cells,dirty:true};
  });
}
export async function receive(id:string,cells:Cell[]):Promise<LocalList> {
  return transaction(id,(list,who)=>{
    if(!list)throw new Error("List not found.");
    const result=applyRemote({cells:list.cells,clock:who.clock,actor:who.actor},cells);
    const merged=result.cells;
    who.clock=result.clock;
    return {...list,cells:merged,dirty:encode(canonical(merged))!==encode(canonical(cells))};
  });
}
export async function updateAccess(id:string,patch:Partial<Pick<LocalList,"editToken"|"ownerToken"|"pendingCreate"|"revoked">>) {
  return transaction(id,(list)=>{if(!list)throw new Error("List not found.");return {...list,...patch};});
}

export function closeStorage(){ connection?.then(db=>db.close()); connection=undefined; channel?.close(); channel=undefined; }

export async function importShared(incoming:LocalList):Promise<LocalList> {
  return transaction(incoming.id,(old,who)=>{
    const result=applyRemote({cells:old?.cells||[],clock:who.clock,actor:who.actor},incoming.cells);
    who.clock=result.clock;
    return {...incoming,...old,cells:result.cells,editToken:incoming.editToken||old?.editToken||"",
      ownerToken:incoming.ownerToken||old?.ownerToken,pendingCreate:false,revoked:false,opened:Date.now(),
      dirty:encode(canonical(result.cells))!==encode(canonical(incoming.cells))};
  });
}
