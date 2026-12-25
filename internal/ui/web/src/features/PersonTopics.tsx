// Flat presentation only. A persisted workspace preference chooses one existing
// Main root; message activity and matching names never change its audience.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { IconAlertCircle, IconListSearch, IconPlus } from "@tabler/icons-react";
import type { T } from "../api";
import { errorText } from "../api";
import { useApp, useWide } from "../context";
import { useStore } from "../store";
import { personRoots, personTopicEntries, type PersonTopicEntry } from "../person-topics.mjs";
import { firstLine, personName, topicMark, topicOf, TOPICS, type Topic } from "../model";
import { Button } from "../ui/Button";
import { AllTopics } from "./Conversation.alltopics";
import { TopicMark, TopicMenu, TopicNeedsBar, phoneChip, steadyBar, topicLabel, useBarRoom } from "./Conversation.topics";

export function PersonTopics({ dm, main, onMain }: { dm: T.DMThread; main: string; onMain: () => void }) {
 const store=useApp();
 const wide=useWide();
 const overview=useStore(store,s=>s.overview);
 const storeViews=useStore(store,s=>s.views);
 const draft=useStore(store,s=>s.drafts[dm.id]);
 const roots=personRoots(overview,dm), rootIDs=roots.map(r=>r.id).sort().join("\n");
 const [views,setViews]=useState<Record<string,T.DMThread>>({});
 const [open,setOpen]=useState(false);
 const [loading,setLoading]=useState(true),[failed,setFailed]=useState("");
 const stamps=useRef<Record<string,string>>({}),asked=useRef<Record<string,string>>({}),mounted=useRef(true);
 const stamp=(r:T.DMSummary)=>JSON.stringify([r.count,r.last_at,r.unread]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{
  let alive=true;
  const cached=store.get().views;
  const available:Record<string,T.DMThread>={};
  for(const r of roots){const view=r.id===dm.id?dm:views[r.id]||cached[r.id] as T.DMThread|undefined;if(view)available[r.id]=view;}
  const currentRoot=roots.find(r=>r.id===dm.id);if(currentRoot)stamps.current[dm.id]=stamp(currentRoot);
  // Keep a sibling read that landed after this render.
  setViews(now=>Object.fromEntries(roots.flatMap(r=>{const view=r.id===dm.id?dm:now[r.id]||available[r.id];return view?[[r.id,view]]:[];})));
  const missing=roots.filter(r=>r.id!==dm.id&&(!available[r.id]||stamps.current[r.id]!==stamp(r)));
  if(!open){
   setLoading(!!missing.length);setFailed("");
   // The tabs show sibling roots' topics too: read each sibling once for
   // each summary it reports, so an unrelated update reads nothing. A
   // failed read waits for the next summary or for All topics.
   for(const r of missing){
    const at=stamp(r);
    if(asked.current[r.id]===at)continue;
    asked.current[r.id]=at;
    void store.api.dm(r.id).then(view=>{
     if(!mounted.current||asked.current[r.id]!==at)return;
     stamps.current[r.id]=at;setViews(now=>({...now,[r.id]:view}));
     setLoading(missing.some(m=>stamps.current[m.id]!==stamp(m)));
    },()=>{});
   }
   return;
  }
  setLoading(!!missing.length);setFailed("");
  if(missing.length)void Promise.allSettled(missing.map(r=>store.api.dm(r.id))).then(results=>{
   if(!alive)return;
   const loaded:Record<string,T.DMThread>={},errors:string[]=[];
   results.forEach((result,i)=>{if(result.status==="fulfilled"){loaded[missing[i].id]=result.value;stamps.current[missing[i].id]=stamp(missing[i]);}else errors.push(errorText(result.reason));});
   setViews(current=>({...current,...loaded}));setFailed(errors.length?"Some topics could not load: "+errors[0]:"");setLoading(false);
  });
  return()=>{alive=false;};
 },[store,dm,rootIDs,overview?.seq,open]);
 const currentViews:Record<string,T.DMThread>={...views};
 for(const r of roots){
  if(r.id===dm.id)currentViews[r.id]=dm;
  else {
   // A sibling read answered for the latest summary. Only a strictly
   // newer store view can displace it, especially on hosts without seq.
   const cached=storeViews[r.id] as T.DMThread|undefined;
   if(cached&&(!currentViews[r.id]||(cached.seq||0)>(currentViews[r.id].seq||0)))currentViews[r.id]=cached;
  }
 }
 const entries=personTopicEntries(roots,currentViews,main);
 const current=entries.find(e=>e.conv===dm.id&&e.topic===(draft?.topic||""));
 const selectedTopic=current?.native?topicOf({...current.native,conv:current.conv}):current?.main?{...topicOf({...current.main,conv:current.conv}),root:true}:null;
 const selectedMain=dm.id===main&&!draft?.topic&&!draft?.newTopic;
 const choose=(e:PersonTopicEntry)=>{
  setOpen(false);
  void store.openUnread({kind:"dm",id:e.conv},e.topic);
 };
 const flatTopics:Topic[]=entries.map(e=>e.native?{...topicOf({...e.native,conv:e.conv}),id:e.key,orderID:e.topic}:e.main?{...topicOf({...e.main,conv:e.conv}),id:e.key,orderID:"",root:true}:{id:e.key,conv:e.conv,peer:"",title:e.title,last:e.last,lastAt:e.root.last_at||e.root.created,unread:e.unread,needsYou:0,waiting:false,pending:false,state:"active",renamed:false,count:e.count,quietSince:e.root.last_at||e.root.created});
 const change=async(what:"done"|"archive",ids:string[],counts:Record<string,number>)=>{
  const groups=new Map<string,{ids:string[];counts:Record<string,number>}>();
  for(const e of entries.filter(e=>e.native&&ids.includes(e.key))){const group=groups.get(e.conv)||{ids:[],counts:{}};group.ids.push(e.topic);group.counts[e.topic]=counts[e.key];groups.set(e.conv,group);}
  const mainResults=await Promise.all(entries.filter(e=>e.main&&ids.includes(e.key)).map(async e=>{
   if(what==="done")return undefined;
   const result=await store.changeTopic(what,{conv:e.conv,root:true,peer:"",id:"",count:counts[e.key]});
   if(result)try{const loaded=await store.api.dm(e.conv);setViews(current=>({...current,[e.conv]:loaded}));}catch(error){setFailed(errorText(error));}
   return result;
  }));
  const results=await Promise.all([...groups].map(async([conv,group])=>{
   const result=await store.run(api=>api.changeTopic(what,{conv,peer:"",id:"",...group}));
   if(!result)return undefined;
   try{const loaded=await store.api.dm(conv);setViews(current=>({...current,[conv]:loaded}));}catch(error){setFailed(errorText(error));}
   return result;
  }));
  return [...mainResults,...results].every(Boolean)?{note:[...mainResults,...results].map(r=>r!.note).join(" ")}:undefined;
 };
 const knownCount=!loading&&!failed;
 const mainView=main===dm.id?dm:currentViews[main];
 const mainUnread=mainView?.main_topic?.unread||0;
 const mainTopic=mainView?.main_topic?{...topicOf({...mainView.main_topic,conv:main}),root:true}:null;
 const mainMark=mainTopic?topicMark(mainTopic):null;
 // Active topics keep their tabs while Main or another topic is open, as in
 // the agent topic bar (steadyBar). Unread topics take a tab even when
 // archived. The open one keeps its tab on any width.
 const nav=useRef<HTMLElement>(null),mainRef=useRef<HTMLButtonElement>(null),allRef=useRef<HTMLButtonElement>(null),newRef=useRef<HTMLButtonElement>(null);
 const barHidden=selectedMain&&!(dm.topics?.length)&&roots.length<=1;
 const {room}=useBarRoom(nav,[mainRef,allRef,newRef],0,1,[entries.length,wide,barHidden]);
 const openTab=flatTopics.find(t=>t.id===current?.key)||null,openKey=openTab?.id||"";
 const bar=useRef<{ids:string[];open:string;left:string}>({ids:[],open:openKey,left:""});
 if(openKey!==bar.current.open)bar.current={...bar.current,open:openKey,left:bar.current.open};
 const tabs=steadyBar(bar.current.ids,flatTopics.filter(t=>t.unread>0||t.needsYou>0||t.state!=="archived"&&t.count>0),openTab,bar.current.left,Math.max(room,openTab?1:0));
 bar.current.ids=tabs.map(t=>t.id);
 // A clicked tab becomes the open topic's menu button: focus stays on it.
 const refocus=useRef("");
 useLayoutEffect(()=>{
  if(!openKey||refocus.current!==openKey)return;
  refocus.current="";
  nav.current?.querySelector<HTMLElement>("[data-topic=\""+CSS.escape(openKey)+"\"]")?.focus({preventScroll:true});
 },[openKey]);
 const hiddenNeeds=flatTopics.filter(t=>!tabs.some(p=>p.id===t.id)&&t.needsYou>0).length;
 const openNeedsTopic=selectedMain?mainTopic:selectedTopic;
 // On a phone only the width clips, so the chip's 44px tap area (phoneChip) is not cut off.
 const chip=(wide?"min-h-11 min-w-0 truncate ":phoneChip+"min-w-11 overflow-x-clip text-ellipsis whitespace-nowrap ")+"rounded-full px-3 text-[14px] font-semibold stroke ";
 // All is drawn like the chips beside it; New topic has no outline, so its whole 44px box can be the button.
 const phoneButton=wide?"":phoneChip+"!min-h-9 min-w-11 ";
 // Same width rule as the agent topic bar: a wide screen caps the open topic's chip.
 const width={maxWidth:wide?TOPICS.chipMaxWidth:undefined};
 // Same rule as the agent topic bar: a person chat with only its main topic
 // shows no bar. New topic is in the chat's ⋮ menu (Conversation.header).
 if(barHidden)return <TopicNeedsBar topic={mainTopic} dm={dm} />;
 return <>
  <nav ref={nav} aria-label="Topics" data-part="topic-bar" className={"flex min-w-0 items-center gap-2 border-b border-hairline bg-canvas "+(wide?"px-4 py-2":"px-3 py-1")}>
   <button ref={mainRef} type="button" aria-pressed={selectedMain} aria-label={["Main",mainMark?.word,mainUnread?mainUnread+" unread":""].filter(Boolean).join(", ")} onClick={onMain} className={chip+"inline-flex shrink-0 items-center gap-1.5 "+(selectedMain?"bg-ink text-canvas":"bg-surface")}>{mainTopic&&<TopicMark t={mainTopic} compact onInk={selectedMain} />}Main{mainUnread>0&&<span aria-hidden="true" className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[13px] font-bold text-on-danger tnum">{mainUnread}</span>}</button>
   {tabs.map(t=>{
    const lit=t.id===openKey;
    const body=(topic:Topic)=><><TopicMark t={topic} compact onInk={lit} /><span className="min-w-0 truncate">{firstLine(topic.title,30,topic.renamed)}</span>{topic.unread>0&&<span aria-hidden="true" className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-danger px-1 text-[13px] font-bold text-on-danger tnum">{topic.unread}</span>}</>;
    const tab=chip+"inline-flex items-center gap-1.5 "+(lit?"bg-ink text-canvas":"bg-surface text-ink hover:bg-sunken");
    if(lit&&selectedTopic)return <TopicMenu key={t.id} topic={selectedTopic} onAll={()=>setOpen(true)} trigger={<Menu.Trigger data-topic={t.id} aria-current="true" style={width} className={tab} aria-label={topicLabel(selectedTopic)+", open topic, menu"}>{body(selectedTopic)}</Menu.Trigger>}/>;
    return <button key={t.id} type="button" data-topic={t.id} aria-current={lit?"true":undefined} aria-label={topicLabel(t)} title={t.title} style={width} className={tab}
     onClick={()=>{if(lit){setOpen(true);return;}const e=entries.find(e=>e.key===t.id);if(e){refocus.current=t.id;choose(e);}}}>{body(t)}</button>;
   })}
   <span aria-hidden="true" className="ml-auto" />
   <Button ref={allRef} size="sm" variant="outline" className={phoneButton+"shrink-0"+(wide?"":" max-[359px]:text-[0px]")} onClick={()=>setOpen(true)} aria-label={"All topics"+(knownCount?" ("+entries.length+")":"")+(hiddenNeeds?", "+hiddenNeeds+(hiddenNeeds===1?" needs you":" need you"):"")}>{hiddenNeeds>0&&<span aria-hidden="true" className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-act px-1 text-[13px] font-bold text-act-ink tnum">{wide?(hiddenNeeds>99?"99+":hiddenNeeds):<IconAlertCircle size={14} stroke={2.6} />}</span>}{wide?<>{hiddenNeeds===0&&<IconListSearch size={18} stroke={2.2} aria-hidden="true" className="shrink-0" />}{"All topics"+(knownCount?" ("+entries.length+")":"")}</>:<>{hiddenNeeds===0&&<IconListSearch size={18} stroke={2.2} aria-hidden="true" className="shrink-0" />}{"All"+(knownCount?" "+entries.length:"")}</>}</Button>
   <Button ref={newRef} size="sm" variant="ghost" className={(wide?"":"-my-1 min-h-11 min-w-11 ")+"shrink-0 !text-agent-ink"} aria-label="New topic" aria-pressed={!!draft?.newTopic} onClick={()=>store.setDraft(dm.id,{...store.draft(dm.id),topic:undefined,newTopic:!draft?.newTopic,replyTo:undefined})}><IconPlus size={18} stroke={2.2} aria-hidden="true" />{wide&&"New topic"}</Button>
  </nav>
  <TopicNeedsBar topic={openNeedsTopic} dm={selectedMain?mainView:dm} />
  <AllTopics open={open} onOpenChange={setOpen} peer="" conv={dm.id} agent={personName(dm.peer)} current={current?.key} flat={{topics:flatTopics,loading,failed,canSelect:id=>!!entries.find(e=>e.key===id&&(e.native||e.main)),detail:id=>{const e=entries.find(e=>e.key===id)!;return e.count+" "+(e.count===1?"message":"messages")+(e.guests?" · "+e.guests+(e.guests===1?" guest":" guests"):"");},choose:id=>{const e=entries.find(e=>e.key===id);if(e)choose(e);},change}}/>

 </>;
}
