import { useState } from "react";
import { IconChevronLeft } from "@tabler/icons-react";
import { useApp } from "../context";
import { useStore } from "../store";
import { outboxAttention } from "../outbox-attention";
import { Button } from "../ui/Button";
import { ScheduleDialogs } from "./Composer.schedule";
import { DraftsView } from "./Outbox.drafts";
import { Reminders } from "./Reminders";

const sections = ["scheduled", "drafts", "reminders"] as const;
const titles = { scheduled: "Scheduled", drafts: "Drafts", reminders: "Reminders" };

/** A workspace's locally held work. Visiting this page never sends anything. */
export function Outbox({ embedded = false }: { embedded?: boolean } = {}) {
  const store = useApp();
  const section = useStore(store, s => s.section);
  const overview = useStore(store, s => s.overview);
  const saves = useStore(store, s => s.scheduleSaves);
  const [recovery, setRecovery] = useState("");
  const [refresh, setRefresh] = useState(0);
  const unresolved = Object.values(saves).filter(s=>s.status === "saving" || s.status === "uncertain");
  const current = sections.find(s => s === section) || "scheduled";
  const attention = outboxAttention(overview);
  // Inside Chats it is one of the list's filters (owner, 2026-12-20): no
  // page title or way back of its own; the Chats filters are right above.
  return <section aria-label="Outbox" className={embedded ? "w-full px-4 pb-5 pt-1 lg:px-3" : "mx-auto w-full max-w-4xl px-4 py-5 sm:px-6"}>
    {embedded ? <h2 className="sr-only">Outbox</h2> : <>
      <button type="button" onClick={() => store.showTab("chats")} className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 rounded-full px-2 text-[15px] font-semibold text-text-2 hover:bg-sunken"><IconChevronLeft size={20} aria-hidden="true" />Chats</button>
      <h1 className="font-display text-3xl font-extrabold tracking-tight">Outbox</h1>
      <p className="mt-2 text-sm text-text-2">Scheduled messages, unfinished drafts and your personal reminders.</p>
    </>}
    <nav aria-label="Outbox" className={embedded ? "my-3 flex flex-wrap gap-1" : "my-4 flex flex-wrap gap-2"}>
      {sections.map(s => <Button key={s} size={embedded ? "sm" : undefined} variant={s === current ? "outline" : "ghost"} aria-current={s === current ? "page" : undefined}
        aria-label={attention[s] ? `${titles[s]}, ${attention[s]} ${attention[s] === 1 ? "reminder" : "reminders"} due` : undefined}
        onClick={() => store.showTab("outbox", s)}>
        {titles[s]}
        {attention[s] > 0 && <span data-outbox-attention={s} aria-hidden="true" className="whitespace-nowrap rounded-full bg-act px-2 py-px text-[13px] text-act-ink stroke tnum">{attention[s]} due</span>}
      </Button>)}
    </nav>
    {current === "scheduled" ? overview?.schedules
      ? <>
        {!!unresolved.length&&<section aria-label="Unconfirmed schedule saves" className="mb-4 rounded-xl bg-sunken p-3 text-sm">
          <p className="font-semibold">Some saves need confirmation</p>
          <p>Review the original save before scheduling the same message again.</p>
          {unresolved.map(s=><div key={s.id} className="mt-2 flex items-center justify-between gap-2"><span className="min-w-0 truncate">{overview.dms?.find(d=>d.id===s.conv)?.title || "Chat "+s.conv.slice(0,8)}</span><Button size="sm" disabled={s.status === "saving"} onClick={()=>setRecovery(s.conv)}>{s.status === "saving" ? "Saving…" : "Review save"}</Button></div>)}
        </section>}
        <ScheduleDialogs key={refresh} page pane="list" onPane={() => {}} conv="" reason="" capture={() => ({ draft: { text: "" }, body: "" })} />
        {recovery&&<ScheduleDialogs key={recovery} reviewOnly pane="create" onPane={pane=>{setRecovery("");if(pane==="list")setRefresh(n=>n+1);}} conv={recovery} reason="" capture={() => ({ draft: { text: "" }, body: "" })} />}
      </>
      : <p className="py-5 text-text-2">Scheduled sending is unavailable on this host.</p>
      : current === "drafts" ? <DraftsView /> : <Reminders />}
  </section>;
}
