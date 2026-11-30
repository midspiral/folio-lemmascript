import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, Check, Copy, Link2, MoreHorizontal, X, Trash2, Pencil, WifiOff, CheckCheck, BookOpen, Luggage, ShoppingBasket, FileText, RotateCcw, ChevronDown, LoaderCircle, Menu, ShieldCheck } from "lucide-react";
import * as store from "./storage";
import type { Cell } from "./core";
import { decodeCells, secret, TITLE_ID } from "./wire";
import { Sync, type SyncStatus } from "./sync";

const titleOf=(list:store.LocalList)=>list.cells.find(c=>c.id===TITLE_ID)?.text||"Untitled list";
const visible=(list:store.LocalList)=>list.cells.filter(c=>c.id!==TITLE_ID&&!c.deleted).sort((a,b)=>Number(a.id.split(":")[1])-Number(b.id.split(":")[1])||(a.id<b.id?-1:a.id>b.id?1:0));
const templates=[
  {name:"Weekend away",hint:"Less remembering. More going.",icon:Luggage,items:["Book somewhere to stay","Pack a change of clothes","Chargers & headphones","Toothbrush & little essentials","Water bottle","Check the weather"]},
  {name:"Weekly essentials",hint:"The things that keep life moving.",icon:ShoppingBasket,items:["Fresh fruit & vegetables","Bread & breakfast things","Something easy for dinner","Check household supplies","Plan one thing to look forward to"]},
  {name:"A blank page",hint:"Make room for your own plans.",icon:FileText,items:[]}
];
function Modal({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();return()=>ref.current?.close();},[]);
  return <dialog ref={ref} className="modal" aria-label={title} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <header className="modal-head"><h2>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={20}/></button></header>{children}
  </dialog>;
}
function Brand(){return <div className="brand"><span className="brand-mark"><BookOpen size={24}/></span><span>folio<span className="brand-period">.</span></span></div>;}
export default function App(){
  const [all,setAll]=useState<store.LocalList[]>([]);
  const [selected,setSelected]=useState<string|null>(null);
  const [ready,setReady]=useState(false);
  const [status,setStatus]=useState<SyncStatus>("connecting");
  const [error,setError]=useState("");
  const [modal,setModal]=useState<"new"|"share"|"delete"|null>(null);
  const [menu,setMenu]=useState(false);
  const [mobileNav,setMobileNav]=useState(false);
  const [newTitle,setNewTitle]=useState("");
  const [newItems,setNewItems]=useState<string[]>([]);
  const [input,setInput]=useState("");
  const [editing,setEditing]=useState<string|null>(null);
  const [editText,setEditText]=useState("");
  const [completed,setCompleted]=useState(true);
  const [busy,setBusy]=useState(false);
  const [copied,setCopied]=useState("");
  const [toast,setToast]=useState<{text:string;undo?:()=>void}|null>(null);
  const navigation=useRef(0);
  const connections=useRef(new Map<string,Sync>());
  const connectionStates=useRef(new Map<string,SyncStatus>());
  const activeList=useRef(selected);activeList.current=selected;
  const inputRef=useRef<HTMLInputElement>(null);
  const list=all.find(l=>l.id===selected);
  const refresh=useCallback(async()=>{try{setAll(await store.lists());}catch{setError("Folio couldn't open local storage. Check your browser's storage settings.");}},[]);
  useEffect(()=>{void refresh();return store.subscribe(()=>{void refresh();});},[refresh]);
  useEffect(()=>{
    let cancelled=false;
    async function openRoute(){
      const version=++navigation.current;
      const id=/^\/list\/([a-f0-9-]{36})$/.exec(location.pathname)?.[1];
      if(!id){setSelected(null);setReady(true);return;}
      try{
        const params=new URLSearchParams(location.hash.slice(1));
        const owner=params.get("owner")||undefined,edit=params.get("edit")||undefined;
        let cached=await store.load(id);
        if(cached&&(!(owner||edit)||(owner||edit)===cached.ownerToken||(owner||edit)===cached.editToken)){
          if(!cancelled&&version===navigation.current){setSelected(id);history.replaceState(null,"","/list/"+id+(cached.editToken?"#edit="+cached.editToken:""));}
        }else{
          const token=owner||edit;if(!token)throw new Error("Open the complete shared link to access this list.");
          if(!navigator.onLine)throw new Error("Connect once to open a new shared list. It will then be available offline.");
          const response=await fetch("/api/lists/"+id,{headers:{Authorization:"Bearer "+token}});
          const body=await response.json() as {error?:string;cells?:unknown};
          if(!response.ok)throw new Error(body.error||"This link is unavailable.");
          if(cancelled||version!==navigation.current)return;
          connections.current.get(id)?.stop();connections.current.delete(id);
          const imported=await store.importShared({id,cells:decodeCells(body.cells),editToken:edit||"",ownerToken:owner,pendingCreate:false,dirty:false,opened:Date.now()});
          if(!cancelled&&version===navigation.current){setSelected(id);history.replaceState(null,"","/list/"+id+(imported.editToken?"#edit="+imported.editToken:""));}
        }
      }catch(e){if(!cancelled&&version===navigation.current)setError(e instanceof Error?e.message:"Couldn't open this list.");}
      if(!cancelled&&version===navigation.current){setReady(true);void refresh();}
    }
    void openRoute();window.addEventListener("popstate",openRoute);
    return()=>{cancelled=true;window.removeEventListener("popstate",openRoute);};
  },[refresh]);
  useEffect(()=>{
    const ids=new Set(all.map(l=>l.id));
    for(const [id,sync] of connections.current){
      if(!ids.has(id)){sync.stop();connections.current.delete(id);connectionStates.current.delete(id);}
    }
    for(const l of all){
      if(connections.current.has(l.id))continue;
      const sync=new Sync(l.id,(state,message)=>{
        connectionStates.current.set(l.id,state);
        if(activeList.current===l.id){setStatus(state);if(message)setError(message);}
      });
      connections.current.set(l.id,sync);sync.start();
    }
  },[all]);
  useEffect(()=>{if(selected)setStatus(connectionStates.current.get(selected)||"connecting");},[selected]);
  useEffect(()=>()=>{for(const sync of connections.current.values())sync.stop();connections.current.clear();},[]);
  useEffect(()=>{if(!toast)return;const timeout=setTimeout(()=>setToast(null),6500);return()=>clearTimeout(timeout);},[toast]);
  const fail=(e:unknown)=>setError(e instanceof Error?e.message:"Something went wrong. Your saved changes are still here.");
  const open=(l:store.LocalList)=>{navigation.current++;setSelected(l.id);setMenu(false);setMobileNav(false);setError("");history.pushState(null,"","/list/"+l.id+(l.editToken?"#edit="+l.editToken:""));};
  const home=()=>{navigation.current++;setSelected(null);setMobileNav(false);history.pushState(null,"","/");};
  async function makeList(event?:React.FormEvent){
    event?.preventDefault();if(busy)return;setBusy(true);
    try{const created=await store.create(newTitle,newItems);open(created);setModal(null);setNewTitle("");setNewItems([]);setToast({text:"A fresh page. Make it yours."});}catch(e){fail(e);}finally{setBusy(false);}
  }
  const startTemplate=(name:string,items:string[])=>{setNewTitle(name==="A blank page"?"":name);setNewItems(items);setModal("new");};
  const change=async(action:store.Edit)=>{if(!list)return;try{await store.edit(list.id,action);return true;}catch(e){fail(e);return false;}};
  const add=async(e:React.FormEvent)=>{e.preventDefault();if(!list||!input.trim()||busy)return;setBusy(true);try{await store.edit(list.id,{kind:"add",text:input});setInput("");inputRef.current?.focus();}catch(e){fail(e);}finally{setBusy(false);}};
  const check=async(c:Cell)=>{await change({kind:"check",id:c.id,done:!c.done});};
  const remove=async(c:Cell)=>{if(!list)return;const id=list.id;if(!await change({kind:"remove",id:c.id}))return;setToast({text:"Item removed.",undo:()=>{void store.edit(id,{kind:"add",text:c.text,done:c.done}).catch(fail);}});};
  async function rename(e:React.FormEvent){e.preventDefault();if(editing&&editText.trim()){if(await change({kind:"text",id:editing,text:editText}))setEditing(null);}}
  async function duplicate(){if(!list)return;try{const fresh=await store.create(titleOf(list)+" · fresh copy",visible(list).map(c=>c.text));open(fresh);setToast({text:"Fresh list, familiar plans. Everything is unchecked."});}catch(e){fail(e);}}
  const sharedUrl=list?location.origin+"/list/"+list.id+"#edit="+list.editToken:"";
  const ownerUrl=list?location.origin+"/list/"+list.id+"#owner="+list.ownerToken:"";
  async function copy(text:string,label:string){try{await navigator.clipboard.writeText(text);setCopied(label);setTimeout(()=>setCopied(""),2000);}catch{setError("Select the link and copy it using your browser.");}}
  async function rotate(){
    if(!list?.ownerToken)return;setBusy(true);
    try{const token=secret();const res=await fetch("/api/lists/"+list.id+"/rotate",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+list.ownerToken},body:JSON.stringify({editToken:token})});if(!res.ok)throw new Error("Link replacement couldn't be confirmed. Reconnect and retry.");await store.updateAccess(list.id,{editToken:token});if(activeList.current===list.id)history.replaceState(null,"","/list/"+list.id+"#edit="+token);setToast({text:"New shared link ready. The previous link no longer syncs."});}catch(e){fail(e);}finally{setBusy(false);}
  }
  async function deleteList(){
    if(!list)return;setBusy(true);
    try{
      if(list.ownerToken&&!list.pendingCreate){const response=await fetch("/api/lists/"+list.id,{method:"DELETE",headers:{Authorization:"Bearer "+list.ownerToken}});if(!response.ok)throw new Error("Connect to delete this shared list.");}
      await store.forget(list.id);setModal(null);home();setToast({text:list.ownerToken?"List deleted.":"List removed from this device."});
    }catch(e){fail(e);}finally{setBusy(false);}
  }
  const items=list?visible(list):[];
  const pending=items.filter(c=>!c.done),done=items.filter(c=>c.done);
  const row=(c:Cell)=><li key={c.id} className={"task "+(c.done?"task-done":"")}>
    <button className="checkbox" role="checkbox" aria-checked={c.done} aria-label={(c.done?"Uncheck ":"Check ")+c.text} onClick={()=>void check(c)} disabled={list?.revoked}>{c.done&&<Check size={16} strokeWidth={2.5}/>}</button>
    {editing===c.id?<form className="inline-edit" onSubmit={rename}><input aria-label="Edit item text" autoFocus maxLength={500} value={editText} onChange={e=>setEditText(e.target.value)} onKeyDown={e=>{if(e.key==="Escape")setEditing(null);}}/><button className="small-button">Save</button><button type="button" className="icon-button" aria-label="Cancel edit" onClick={()=>setEditing(null)}><X size={16}/></button></form>:<button className="task-label" aria-label={"Edit "+c.text} onClick={()=>{setEditing(c.id);setEditText(c.text);}} disabled={list?.revoked}>{c.text}</button>}
    <button className="task-remove icon-button" aria-label={"Remove "+c.text} onClick={()=>void remove(c)} disabled={list?.revoked}><X size={16}/></button>
  </li>;
  const statusText={connecting:"Connecting",synced:"All changes saved",saving:"Saving changes",offline:"Saved on this device",revoked:"Sharing access changed",error:"Saved locally · sync needs attention"}[status];
  return <div className="app">
    <aside className={"sidebar "+(mobileNav?"sidebar-open":"")}>
      <button className="brand-button" onClick={home} aria-label="Folio home"><Brand/></button>
      <p className="sidebar-tagline">A little more together.</p>
      <button className="new-list-button" onClick={()=>startTemplate("A blank page",[])}><Plus size={18}/> New list</button>
      <div className="sidebar-section"><span>YOUR LISTS</span><span>{all.length.toString().padStart(2,"0")}</span></div>
      <nav aria-label="Your lists">{all.map(l=><button className={"nav-list "+(l.id===selected?"active":"")} key={l.id} onClick={()=>open(l)}><FileText size={17}/><span>{titleOf(l)}</span><span className="nav-count">{visible(l).filter(c=>!c.done).length}</span></button>)}</nav>
      {all.length===0&&<p className="sidebar-empty">Your plans will feel<br/>right at home here.</p>}
      <button className="sidebar-bottom" onClick={home}><span className="mini-sheets"><BookOpen size={20}/></span><span>A fresh starting point<small>Explore ready-made lists</small></span></button>
      <div className="sidebar-foot"><span>Yours, even offline.</span><span className="tiny-star">✳</span></div>
    </aside>
    {mobileNav&&<button className="nav-backdrop" aria-label="Close navigation" onClick={()=>setMobileNav(false)}/>}
    <main>
      <header className="topbar"><div><button className="icon-button mobile-menu" aria-label="Open lists" onClick={()=>setMobileNav(true)}><Menu size={22}/></button><span className="eyebrow">{list?"YOUR EVERYDAY, IN ORDER":"ROOM FOR WHAT MATTERS"}</span></div><span className="topbar-note">One thing at a time.</span></header>
      {error&&<div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss message" onClick={()=>setError("")}><X size={18}/></button></div>}
      {!ready?<div className="loading"><LoaderCircle className="spin"/> Opening your space…</div>:list?<div className="list-page">
        <div className="list-tools"><span className="list-kicker"><span className="list-icon"><FileText size={18}/></span>{list.ownerToken?"YOUR CHECKLIST":"SHARED CHECKLIST"}</span><div className="tool-actions"><button className="secondary-button" onClick={()=>setModal("share")} disabled={list.pendingCreate||list.revoked}><Link2 size={16}/> Share list</button><div className="menu-anchor"><button className="icon-button more-button" aria-label="List options" aria-expanded={menu} onClick={()=>setMenu(!menu)}><MoreHorizontal size={22}/></button>{menu&&<><button className="menu-scrim" aria-label="Close options" onClick={()=>setMenu(false)}/><div className="dropdown"><button onClick={()=>{setEditing(TITLE_ID);setEditText(titleOf(list));setMenu(false);}}><Pencil size={16}/>Rename list</button><button onClick={()=>void duplicate()}><Copy size={16}/>Start a fresh copy</button><button className="danger" onClick={()=>{setMenu(false);setModal("delete");}}><Trash2 size={16}/>{list.ownerToken?"Delete list":"Remove from device"}</button></div></>}</div></div></div>
        {editing===TITLE_ID?<form className="title-edit" onSubmit={rename}><input autoFocus aria-label="List name" value={editText} maxLength={120} onChange={e=>setEditText(e.target.value)}/><button className="primary-button">Save</button></form>:<h1>{titleOf(list)}</h1>}
        <p className="list-subtitle">{items.length===0?"A little space for whatever comes next.":pending.length===0?"Everything, taken care of. Enjoy that feeling.":pending.length===1?"One last thing. You’re nearly there.":pending.length+" things to go. You’ve got this."}</p>
        <div className="progress-info"><span>{done.length} of {items.length} complete</span><span>{items.length?Math.round(done.length/items.length*100):0}%</span></div><div className="progress-track"><div style={{width:(items.length?done.length/items.length*100:0)+"%"}}/></div>
        {list.revoked&&<div className="access-notice"><p>This link no longer syncs. Your local copy is still here.</p><button className="secondary-button" onClick={()=>void duplicate()}>Make my own copy</button></div>}
        <section className="tasks-section" aria-label="Checklist items"><div className="section-label">TO DO <span>{pending.length}</span></div><ul className="tasks">{pending.map(row)}</ul>
          {pending.length===0&&items.length>0&&<div className="all-done"><CheckCheck size={30}/><span>A satisfying clean slate.</span></div>}
          <form className="add-item" onSubmit={add}><Plus size={20}/><input ref={inputRef} aria-label="Add an item" placeholder="Add something to the list…" value={input} maxLength={500} onChange={e=>setInput(e.target.value)} disabled={list.revoked}/><button disabled={!input.trim()||busy||list.revoked}>Add<span className="enter-hint">↵</span></button></form>
        </section>
        {done.length>0&&<section className="completed-section"><button className="completed-heading" aria-expanded={completed} onClick={()=>setCompleted(!completed)}><ChevronDown size={16} style={{transform:completed?"":"rotate(-90deg)"}}/>COMPLETED<span>{done.length}</span></button>{completed&&<ul className="tasks">{done.map(row)}</ul>}</section>}
        <footer className={"sync-footer "+(status==="revoked"||status==="error"?"sync-warning":"")} aria-live="polite">{status==="offline"?<WifiOff size={15}/>:status==="saving"||status==="connecting"?<LoaderCircle size={15} className="spin"/>:<CheckCheck size={15}/>}<span>{statusText}</span><span className="footer-divider">·</span><span>Changes travel with you.</span></footer>
      </div>:<div className="welcome">
        <div className="welcome-emblem"><BookOpen size={31} strokeWidth={1.4}/></div><p className="eyebrow">WELCOME TO YOUR FOLIO</p><h1>Less to remember.<br/><em>More room to live.</em></h1><p className="welcome-copy">Everyday lists, shared plans, and the little things<br className="desktop-break"/> you don’t want to forget. All together, wherever you are.</p>
        <button className="primary-button welcome-button" onClick={()=>startTemplate("A blank page",[])}><Plus size={18}/> Make a list</button>
        <div className="template-intro"><span>A LITTLE HEAD START</span><span>Make any of these your own.</span></div>
        <div className="template-grid">{templates.map(t=><button className="template-card" key={t.name} onClick={()=>startTemplate(t.name,t.items)}><span className="template-icon"><t.icon size={24} strokeWidth={1.5}/></span><h3>{t.name}</h3><p>{t.hint}</p><span className="template-action">Use this list <Plus size={15}/></span></button>)}</div>
        <div className="welcome-footer"><span><WifiOff size={16}/> Works offline</span><span><Link2 size={16}/> Share with a link</span><span><RotateCcw size={16}/> Use it again</span></div>
      </div>}
    </main>
    {modal==="new"&&<Modal title="A fresh page" onClose={()=>setModal(null)}><p className="modal-copy">Give your list a name. The rest can come as you go.</p><form onSubmit={makeList}><label className="field-label" htmlFor="new-title">LIST NAME</label><input id="new-title" className="text-input" autoFocus placeholder="What are you planning?" value={newTitle} maxLength={120} onChange={e=>setNewTitle(e.target.value)}/>{newItems.length>0&&<p className="form-note">{newItems.length} starter items, ready to make your own.</p>}<button className="primary-button full-width" disabled={busy}>{busy?"Creating…":"Create list"}</button></form></Modal>}
    {modal==="share"&&list&&<Modal title="Better together" onClose={()=>setModal(null)}><p className="modal-copy">Anyone with this link can add, edit, and check off items. Send it to your people.</p>{list.editToken?<><label className="field-label" htmlFor="share-link">SHARED EDIT LINK</label><div className="copy-field"><input id="share-link" readOnly value={sharedUrl} onFocus={e=>e.target.select()}/><button aria-label="Copy shared link" onClick={()=>void copy(sharedUrl,"edit")}>{copied==="edit"?<Check size={18}/>:<Copy size={18}/>}</button></div></>:<p className="form-note">Replace the shared link below to create an invitation.</p>}<div className="sharing-note"><Link2 size={16}/><span>No accounts. Just a shared page.</span></div>{list.ownerToken&&<details className="owner-settings"><summary><ShieldCheck size={16}/> Creator controls</summary><p>Keep your management link private. It can replace sharing access or delete the list.</p><label className="field-label" htmlFor="owner-link">PRIVATE MANAGEMENT LINK</label><div className="copy-field"><input id="owner-link" readOnly value={ownerUrl} onFocus={e=>e.target.select()}/><button aria-label="Copy management link" onClick={()=>void copy(ownerUrl,"owner")}>{copied==="owner"?<Check size={18}/>:<Copy size={18}/>}</button></div><button className="secondary-button full-width" disabled={busy} onClick={()=>void rotate()}><RotateCcw size={15}/>Replace shared link</button><p className="form-note">The previous shared link will stop syncing. Copies already downloaded stay on those devices.</p></details>}</Modal>}
    {modal==="delete"&&list&&<Modal title={list.ownerToken?"Delete this list?":"Remove from this device?"} onClose={()=>setModal(null)}><p className="modal-copy">{list.ownerToken?"This ends sharing and deletes the server’s copy. Other people may still have offline copies.":"The shared list stays available to everyone else. You can reopen it with its link."}</p><div className="dialog-actions"><button className="secondary-button" onClick={()=>setModal(null)}>Keep list</button><button className="danger-button" disabled={busy} onClick={()=>void deleteList()}>{busy?"Removing…":list.ownerToken?"Delete list":"Remove"}</button></div></Modal>}
    {toast&&<div className="toast" role="status"><Check size={16}/><span>{toast.text}</span>{toast.undo&&<button onClick={()=>{toast.undo?.();setToast(null);}}>Undo</button>}<button className="toast-close" aria-label="Dismiss notification" onClick={()=>setToast(null)}><X size={15}/></button></div>}
  </div>;
}
