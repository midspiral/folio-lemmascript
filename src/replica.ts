import { type Cell, changeText, changeDone, deleteCell } from "./core";
import { checkedMerge, maxClock, MAX_CLOCK, MAX_CELLS, TITLE_ID } from "./wire";
export interface Replica { cells:Cell[]; clock:number; actor:bigint }
export type Edit={kind:"add";text:string;done?:boolean}|{kind:"text";id:string;text:string}|{kind:"check";id:string;done:boolean}|{kind:"remove";id:string};
export function applyLocal(replica:Replica,action:Edit):Replica {
  const clock=Math.max(replica.clock,maxClock(replica.cells))+1;
  if(clock>MAX_CLOCK)throw new Error("Edit clock exhausted; create a fresh list.");
  const actor=replica.actor;
  let cells=replica.cells;
  if(action.kind==="add"){
    if(cells.length>=MAX_CELLS)throw new Error("This list is full. Make a fresh copy.");
    const text=action.text.trim();if(!text||text.length>500)throw new Error("Use between 1 and 500 characters.");
    const id=actor.toString(16).padStart(32,"0")+":"+clock;
    cells=[...cells,{id,text,deleted:false,done:action.done||false,textClock:clock,textActor:actor,doneClock:clock,doneActor:actor}];
  }else{
    cells=cells.map(c=>{
      if(c.id!==action.id||c.deleted)return c;
      if(action.kind==="remove")return c.id===TITLE_ID?c:deleteCell(c);
      if(action.kind==="check")return c.id===TITLE_ID?c:changeDone(c,action.done,clock,actor);
      const text=action.text.trim();if(!text||text.length>500)throw new Error("Use between 1 and 500 characters.");
      return changeText(c,text,clock,actor);
    });
  }
  return {cells,clock,actor};
}
export function applyRemote(replica:Replica,incoming:Cell[]):Replica {
  const cells=checkedMerge(replica.cells,incoming);
  return {...replica,cells,clock:Math.max(replica.clock,maxClock(cells))};
}
