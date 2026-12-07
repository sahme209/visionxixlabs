"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

export type SectionTabItem = {
 id:string;
 label:string;
 /** Items waiting in this section; shown as a small counter on the tab. */
 count?:number;
 tone?:"amber"|"red";
 content:ReactNode;
};

/**
 * Splits a cockpit page into sections behind one segmented tab row. With keepMounted every section stays
 * in the page, so forms keep their state and a link to a heading inside a hidden section (#some-heading)
 * opens that section first.
 */
export function SectionTabs({items, label, keepMounted=false, initialId}: {items:SectionTabItem[];label:string;keepMounted?:boolean;initialId?:string}) {
 const [selected,setSelected]=useState(items.find(item=>item.id===initialId)?.id ?? items[0]?.id);
 const prefix=useId();
 const buttons=useRef<Array<HTMLButtonElement|null>>([]);
 const pendingAnchor=useRef<string|null>(null);
 // A link that changes the requested section (?tab=…) on the same page opens it without a reload.
 useEffect(()=>{if(initialId && items.some(item=>item.id===initialId))setSelected(initialId);},[initialId]); // eslint-disable-line react-hooks/exhaustive-deps
 const openAnchor=useCallback((hash:string)=>{
  let id="";
  try{id=decodeURIComponent(hash.replace(/^#/,""));}catch{return;}
  const target=id ? document.getElementById(id) : null;
  const panel=target?.closest<HTMLElement>("[data-section-tab]");
  if(!target || !panel || !panel.id.startsWith(`${prefix}-`))return;
  pendingAnchor.current=id;
  setSelected(panel.dataset.sectionTab ?? "");
 },[prefix]);
 useEffect(()=>{
  openAnchor(window.location.hash);
  const onHash=()=>openAnchor(window.location.hash);
  // A link to the hash already in the address bar fires no hashchange, so same-page links are handled on click too.
  const onClick=(event:MouseEvent)=>{
   const link=event.target instanceof Element ? event.target.closest("a[href^='#']") : null;
   if(link)openAnchor(link.getAttribute("href") ?? "");
  };
  window.addEventListener("hashchange",onHash);
  document.addEventListener("click",onClick);
  return ()=>{window.removeEventListener("hashchange",onHash);document.removeEventListener("click",onClick);};
 },[openAnchor]);
 useEffect(()=>{
  const id=pendingAnchor.current;
  if(!id)return;
  pendingAnchor.current=null;
  document.getElementById(id)?.scrollIntoView?.({block:"start"});
 },[selected]);
 return <><div role="tablist" aria-label={label} className="cockpit-subtabs">{items.map((item,index)=><button ref={node=>{buttons.current[index]=node;}} key={item.id} type="button" role="tab" id={`${prefix}-${item.id}-tab`} aria-selected={selected===item.id} aria-controls={`${prefix}-${item.id}-panel`} tabIndex={selected===item.id ? 0:-1} onClick={()=>setSelected(item.id)} onKeyDown={event=>{
 let next=index;
 if(event.key==="ArrowRight")next=(index+1)%items.length;
 else if(event.key==="ArrowLeft")next=(index+items.length-1)%items.length;
 else if(event.key==="Home")next=0;
 else if(event.key==="End")next=items.length-1;
 else return;
 event.preventDefault();setSelected(items[next].id);buttons.current[next]?.focus();
 }}>{item.label}{item.count ? <span className="cockpit-subtabs-count" data-tone={item.tone} aria-label={`${item.count} waiting`}>{item.count}</span> : null}</button>)}</div>{items.map(item=>(keepMounted || selected===item.id) && <div key={item.id} role="tabpanel" id={`${prefix}-${item.id}-panel`} aria-labelledby={`${prefix}-${item.id}-tab`} data-section-tab={item.id} hidden={selected!==item.id} className="cockpit-section-panel">{item.content}</div>)}</>;
}
