import * as store from "./storage";
import { decodeCells, encode } from "./wire";
export type SyncStatus="connecting"|"synced"|"saving"|"offline"|"revoked"|"error";
export class Sync {
  private ws?:WebSocket; private stopped=false; private retry?:ReturnType<typeof setTimeout>;
  private unsubscribe?:()=>void; private ready=false; private processing=Promise.resolve();private attempts=0;private connecting=false;
  private onNetwork=()=>{if(navigator.onLine){void this.connect();}else{this.ready=false;this.ws?.close();this.status("offline");}};
  constructor(private id:string,private callback:(status:SyncStatus,message?:string)=>void){}
  private status(state:SyncStatus,message?:string){if(!this.stopped)this.callback(state,message);}
  start(){this.unsubscribe=store.subscribe(()=>{void this.send();});window.addEventListener("online",this.onNetwork);window.addEventListener("offline",this.onNetwork);void this.connect();}
  stop(){this.stopped=true;clearTimeout(this.retry);this.unsubscribe?.();window.removeEventListener("online",this.onNetwork);window.removeEventListener("offline",this.onNetwork);this.ws?.close();}
  private async connect(){
    if(this.stopped||this.connecting||this.ws?.readyState===WebSocket.OPEN||this.ws?.readyState===WebSocket.CONNECTING)return;
    clearTimeout(this.retry);
    if(!navigator.onLine){this.status("offline");return;}
    this.status("connecting");
    this.connecting=true;
    try{
      let list=await store.load(this.id);if(!list||this.stopped)return;
      if(list.revoked){this.status("revoked");return;}
      if(list.pendingCreate){
        const response=await fetch("/api/lists/"+this.id,{method:"PUT",headers:{"Content-Type":"application/json",Authorization:"Bearer "+list.ownerToken},body:encode({cells:list.cells,editToken:list.editToken})});
        if(!response.ok)throw new Error((await response.json() as {error:string}).error);
        list=await store.updateAccess(this.id,{pendingCreate:false});
      }
      if(this.stopped)return;
      const snapshot=await fetch("/api/lists/"+this.id,{headers:{Authorization:"Bearer "+(list.ownerToken||list.editToken)}});
      if(snapshot.status===401||snapshot.status===403||snapshot.status===404){
        await store.updateAccess(this.id,{revoked:true});this.status("revoked");return;
      }
      if(!snapshot.ok)throw new Error("The shared list is temporarily unavailable.");
      const body=await snapshot.json() as {cells:unknown};
      await store.receive(this.id,decodeCells(body.cells));
      if(this.stopped)return;
      const url=new URL("/api/lists/"+this.id+"/socket",location.href);url.protocol=location.protocol==="https:"?"wss:":"ws:";
      const ws=new WebSocket(url,["folio-v1","auth."+ (list.ownerToken||list.editToken)]);this.ws=ws;this.ready=false;
      ws.onopen=()=>ws.send(encode({type:"hello"}));
      ws.onmessage=event=>{
        this.processing=this.processing.then(async()=>{
          if(this.stopped)return;
          const msg=JSON.parse(event.data);
          if(msg.type==="revoked"){await store.updateAccess(this.id,{revoked:true});this.status("revoked");return;}
          if(msg.type==="error"){this.status("error",msg.message);return;}
          if(msg.type==="state"){
            const current=await store.receive(this.id,decodeCells(msg.cells));
            this.ready=true;this.attempts=0;
            this.status(current.dirty?"saving":"synced");
            if(current.dirty)await this.send();
          }
        }).catch(error=>this.status("error",String(error.message||error)));
      };
      ws.onclose=event=>{
        this.ready=false;
        if(this.ws===ws)this.ws=undefined;
        if(this.stopped)return;
        if(event.code===4003){this.status("revoked");void store.updateAccess(this.id,{revoked:true});return;}
        this.status("offline");this.schedule();
      };
      ws.onerror=()=>{this.status("offline");};
    }catch(error){this.status("error",error instanceof Error?error.message:"Sync unavailable.");this.schedule();}finally{this.connecting=false;}
  }
  private schedule(){if(!this.stopped)this.retry=setTimeout(()=>void this.connect(),Math.min(1000*2**this.attempts++,30000));}
  private async send(){
    if(!this.ready||this.ws?.readyState!==WebSocket.OPEN||this.stopped)return;
    const list=await store.load(this.id);
    if(list?.dirty&&!list.revoked){this.status("saving");this.ws.send(encode({type:"sync",cells:list.cells}));}
  }
}
