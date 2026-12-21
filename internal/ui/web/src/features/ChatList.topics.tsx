// Topics in the chat list's search: an agent's topics by name or last line,
// archived ones too (GET /api/topics), so an older conversation is found
// without opening the agent first. The first TOPICS.chatSearchMax show at
// once; "Show more" pages through the rest.
import { useEffect, useLayoutEffect, useState } from "react";
import { errorText } from "../api";
import { useAgentNames, useApp } from "../context";
import { TOPICS, chatList, deviceKind, firstLine, removedDevice, threadRow, topicOf, when, type Topic } from "../model";
import { useStore } from "../store";
import { AgentAvatar } from "../ui/Avatar";
import { Button } from "../ui/Button";
import { usePagedChoices, useSteadyChoices, topicIdentity } from "./Conversation.choices";
import { TopicMark, topicLabel } from "./Conversation.topics";

export function TopicResults({ query, onEmpty }: { query: string; onEmpty: (query: string) => void }) {
  const store = useApp();
  const overview = useStore(store, (s) => s.overview);
  const names = useAgentNames();
  const [q,setQ]=useState(query.trim());
  const revision=useStore(store,s=>s.contentRevision);
  useEffect(()=>{const timer=setTimeout(()=>setQ(query.trim()),TOPICS.searchDelay);return()=>clearTimeout(timer);},[query]);
  const long=q.length>=TOPICS.searchMin;
  const page=usePagedChoices(long,"topic-search/"+q,revision,TOPICS.chatSearchMax,topicIdentity,async(before,limit)=>{
   const p=await store.api.topics({q,before,limit});return {rows:(p.topics||[]).map(topicOf),total:p.matched,next:p.next};
  });
  const stable=useSteadyChoices(page.rows,topicIdentity,"topic-search/"+q);
  const empty = !long || (page.loaded && !page.loading && !page.error && !page.rows.length);
  useLayoutEffect(() => onEmpty(empty ? q : ""), [empty, q, onEmpty]);
  const hits={topics:page.rows,matched:page.total,next:page.next},failed=page.error,more=page.loading,showMore=page.more;
  if (empty) return null;
  const agents = new Map(chatList(overview, names).filter((i) => i.open.kind === "thread").map((i) => [i.peer || "", i.title]));
  for (const t of hits.topics) if (!agents.has(t.peer) && removedDevice(t.peer, overview)) agents.set(t.peer, threadRow(t.peer, overview, names).title); // history, not listed
  return (
    <div className="px-2 pt-4 lg:px-1">
      <h2 className="px-4 pb-1 text-[14px] font-semibold text-muted lg:px-3">
        Topics{hits && hits.matched > hits.topics.length ? " · " + hits.topics.length + " of " + hits.matched : ""}
      </h2>
      {more && !hits.topics.length && <p role="status" className="px-4 text-[14px] text-text-2 lg:px-3">Searching topics…</p>}
      <ul {...stable.bind} aria-label="Matching topics" className="px-2">
        {stable.choices.map(({row:t,present}) => (
          <li key={t.peer + "/" + t.id}>
            <button type="button" aria-disabled={!present} onClick={() => {if(present){stable.release();void store.openUnread({ kind: "thread", id: t.id, peer: t.peer });}}} aria-label={topicLabel(t) + ", with " + (agents.get(t.peer) || t.peer) + ", " + when(t.lastAt)}
              className="flex min-h-11 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-sunken">
              <AgentAvatar seed={t.peer} size={36} device={deviceKind(t.peer)} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{firstLine(t.title, TOPICS.listTitle, t.renamed) || "Untitled"}</span>
                  <time dateTime={t.lastAt} className="shrink-0 text-[13px] font-semibold text-muted tnum">{when(t.lastAt)}</time>
                </span>
                <span className="mt-0.5 flex items-center gap-2">
                  <TopicMark t={t} />
                  <span className="min-w-0 truncate text-[14px] text-text-2">{agents.get(t.peer) || t.peer}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="px-4 text-[14px] text-danger lg:px-3">Topics couldn’t be searched: {failed} <Button size="sm" onClick={page.retry}>Try again</Button></p>}
      {hits.next && !failed && (
        <div className="flex justify-center px-4 pt-1 lg:px-3">
          <Button size="sm" variant="outline" disabled={more} onClick={showMore}>{more ? "Loading topics…" : `Show more topics (${hits.matched - hits.topics.length})`}</Button>
        </div>
      )}
    </div>
  );
}
