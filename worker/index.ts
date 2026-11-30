import { DurableObject } from "cloudflare:workers";
import { checkedMerge, decodeCells, encode, MAX_BYTES, TITLE_ID } from "../src/wire";
import type { Cell } from "../src/core";

interface Env { LISTS: DurableObjectNamespace<ListSync>; ASSETS: Fetcher }
interface Stored { cells: Cell[]; editHash: string; ownerHash: string; epoch: number; deleted: boolean }
interface Peer { role: "owner" | "edit" | "none"; epoch: number }
const json = (value: unknown, status=200) => new Response(encode(value), {status, headers:{"Content-Type":"application/json","Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
const digest = async (token: string) => {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid access link.");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,"0")).join("");
};

export class ListSync extends DurableObject<Env> {
  private record: Stored | undefined;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx,env);
    ctx.blockConcurrencyWhile(async()=>{ this.record=await ctx.storage.get<Stored>("list"); });
  }
  private role(hash: string): Peer["role"] {
    if (!this.record || this.record.deleted) return "none";
    return hash===this.record.ownerHash ? "owner" : hash===this.record.editHash ? "edit" : "none";
  }
  private send(ws: WebSocket, data: unknown) {
    try { ws.send(encode(data)); } catch { try { ws.close(1011,"Connection interrupted"); } catch {} }
  }
  private publish() {
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment() as Peer | null;
      if (!p || p.role==="none") continue;
      if (!this.record || this.record.deleted || (p.role==="edit" && p.epoch!==this.record.epoch)) {
        this.send(ws,{type:"revoked"});
        ws.close(4003,"Sharing access changed");
      } else this.send(ws,{type:"state",cells:this.record.cells});
    }
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade")?.toLowerCase()==="websocket") {
      const protocols=(request.headers.get("Sec-WebSocket-Protocol")||"").split(",").map(p=>p.trim());
      try {
        const hash=await digest(protocols.find(p=>p.startsWith("auth."))?.slice(5)||"");
        return await this.ctx.blockConcurrencyWhile(async()=>{
          const role=this.role(hash);
          if(role==="none"||!this.record||!protocols.includes("folio-v1"))return json({error:"Access required."},403);
          if(this.ctx.getWebSockets().length>=64)return json({error:"Too many open connections."},429);
          const pair=new WebSocketPair();
          const [client,server]=Object.values(pair);
          this.ctx.acceptWebSocket(server);
          server.serializeAttachment({role,epoch:this.record.epoch} satisfies Peer);
          return new Response(null,{status:101,webSocket:client,headers:{"Sec-WebSocket-Protocol":"folio-v1"}});
        });
      }catch{return json({error:"Access required."},403);}
    }
    try {
      if (Number(request.headers.get("Content-Length")||0)>MAX_BYTES) return json({error:"List too large."},413);
      const raw = request.method==="PUT" || request.method==="POST" ? await request.text() : "";
      if (raw.length>MAX_BYTES) return json({error:"List too large."},413);
      const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      const token = request.headers.get("Authorization")?.replace(/^Bearer /,"")||"";
      const hash = await digest(token);
      return await this.ctx.blockConcurrencyWhile(async()=>{
        if (request.method==="PUT") {
          if (this.record) {
            if (this.record.deleted || hash!==this.record.ownerHash) return json({error:"List identity unavailable."},409);
            return json({ok:true});
          }
          const cells=decodeCells(body.cells);
          if (!cells.some(c=>c.id===TITLE_ID)) return json({error:"A list needs a title."},400);
          const editHash=await digest(String(body.editToken||""));
          if (editHash===hash) return json({error:"Owner and shared links must differ."},400);
          const created={cells,editHash,ownerHash:hash,epoch:1,deleted:false};
          await this.ctx.storage.put("list",created);
          this.record=created;
          return json({ok:true},201);
        }
        const role=this.role(hash);
        if (role==="none" || !this.record) return json({error:"This link no longer grants access."},403);
        if (request.method==="GET") return json({cells:this.record.cells});
        if (role!=="owner") return json({error:"Use the private management link."},403);
        if (request.method==="POST" && url.pathname.endsWith("/rotate")) {
          const nextHash=await digest(String(body.editToken||""));
          if (nextHash===this.record.ownerHash) return json({error:"Shared and owner links must differ."},400);
          if (nextHash!==this.record.editHash) {
            const updated={...this.record,editHash:nextHash,epoch:this.record.epoch+1};
            await this.ctx.storage.put("list",updated);
            this.record=updated;
            this.publish();
          }
          return json({ok:true});
        }
        if (request.method==="DELETE") {
          const updated={...this.record,cells:[],deleted:true,epoch:this.record.epoch+1};
          await this.ctx.storage.put("list",updated);
          this.record=updated;
          this.publish();
          return json({ok:true});
        }
        return json({error:"Unknown action."},404);
      });
    } catch (error) { return json({error:error instanceof Error ? error.message : "Invalid request."},400); }
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message!=="string" || message.length>MAX_BYTES) { ws.close(1009,"Message too large"); return; }
    try {
      const msg=JSON.parse(message) as Record<string,unknown>;
      await this.ctx.blockConcurrencyWhile(async()=>{
        if (!this.record || this.record.deleted) { this.send(ws,{type:"revoked"}); ws.close(4003,"List removed"); return; }
        const p=ws.deserializeAttachment() as Peer | null;
        if (!p || p.role==="none" || (p.role==="edit" && p.epoch!==this.record.epoch)) { ws.close(4003,"Access required"); return; }
        if (msg.type==="hello") { this.send(ws,{type:"state",cells:this.record.cells}); return; }
        if (msg.type!=="sync") { this.send(ws,{type:"error",message:"Unknown sync message."}); return; }
        const incoming=decodeCells(msg.cells);
        const updated={...this.record,cells:checkedMerge(this.record.cells,incoming)};
        await this.ctx.storage.put("list",updated);
        this.record=updated;
        this.publish();
      });
    } catch (error) { this.send(ws,{type:"error",message:error instanceof Error ? error.message : "Could not save changes."}); }
  }
  webSocketClose(ws: WebSocket, code: number) { try { ws.close(code===1006 ? 1000 : code,""); } catch {} }
  webSocketError(ws: WebSocket) { try { ws.close(1011,"Connection interrupted"); } catch {} }
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url=new URL(request.url);
    const match=/^\/api\/lists\/([a-f0-9-]{36})(\/socket|\/rotate)?$/.exec(url.pathname);
    if (!match) return json({error:"Unknown route."},404);
    if (request.headers.get("Origin") && request.headers.get("Origin")!==url.origin) return json({error:"Origin not allowed."},403);
    return env.LISTS.getByName(match[1]).fetch(request);
  }
} satisfies ExportedHandler<Env>;
