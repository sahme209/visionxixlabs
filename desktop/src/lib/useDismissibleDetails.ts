import {useEffect,useRef,type KeyboardEvent,type FocusEvent} from 'react';

/** Only for floating menus. Closing keeps children mounted and never submits or
 * discards their form state. Inline evidence/review disclosures do not use it. */
export function useDismissibleDetails(){
 const ref=useRef<HTMLDetailsElement>(null);
 const pressInside=useRef(false);
 useEffect(()=>{
  const outside=(event:PointerEvent)=>{
   const menu=ref.current;
   pressInside.current=Boolean(menu?.open&&event.target instanceof Node&&menu.contains(event.target));
   if(menu?.open&&event.target instanceof Node&&!menu.contains(event.target))menu.open=false;
  };
  const released=()=>{setTimeout(()=>{pressInside.current=false;},0);};
  document.addEventListener('pointerup',released,true);
  document.addEventListener('pointerdown',outside,true);
  return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('pointerup',released,true);};
 },[]);
 const onKeyDown=(event:KeyboardEvent<HTMLDetailsElement>)=>{
  if(event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;
  if(event.key==='Escape'&&event.currentTarget.open){
   event.preventDefault();event.stopPropagation();event.currentTarget.open=false;
   event.currentTarget.querySelector('summary')?.focus();
  }
 };
 // Close when focus moves to another control (Tab). In the macOS app's WebKit a mouse press on a menu
 // button does not focus it and reports the page body as where focus went, so a press inside the menu or a
 // blur to the body is not a reason to close: the button's click would land on a menu that was already gone. Outside
 // presses are handled by the pointerdown listener above.
 const onBlur=(event:FocusEvent<HTMLDetailsElement>)=>{
  const next=event.relatedTarget;
  if(pressInside.current)return;
  if(next instanceof Node&&next!==event.currentTarget.ownerDocument.body&&!event.currentTarget.contains(next))event.currentTarget.open=false;
 };
 return{ref,onKeyDown,onBlur};
}
