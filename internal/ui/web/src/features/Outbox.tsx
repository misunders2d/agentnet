import { useState } from "react";
import { IconChevronLeft, IconClock } from "@tabler/icons-react";
import { useApp } from "../context";
import { useStore } from "../store";
import { outboxAttention } from "../outbox-attention";
import { Button } from "../ui/Button";
import { ScheduleDialogs } from "./Composer.schedule";
import { DraftsView } from "./Outbox.drafts";
import { Empty, chatName } from "./Outbox.parts";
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
    <nav aria-label="Outbox" className={"my-3 flex gap-0.5 rounded-2xl bg-sunken p-0.5 @max-[17rem]:flex-wrap " + (embedded ? "" : "max-w-md")}>
      {sections.map(s => <Button key={s} size={embedded ? "sm" : undefined} variant="ghost" aria-current={s === current ? "page" : undefined}
        aria-label={attention[s] ? `${titles[s]}, ${attention[s]} ${attention[s] === 1 ? "reminder" : "reminders"} due` : undefined}
        className={"min-w-0 flex-auto !rounded-xl !px-2 " + (s === current ? "bg-surface stroke hover:!bg-surface" : "text-text-2")}
        onClick={() => { if (s !== current) store.showTab("outbox", s); }}>
        {titles[s]}
        {attention[s] > 0 && <span data-outbox-attention={s} aria-hidden="true" className="min-w-5 rounded-full bg-danger px-1 text-center text-[13px] font-bold leading-5 text-on-danger tnum">{attention[s]}</span>}
      </Button>)}
    </nav>
    {current === "scheduled" ? overview?.schedules
      ? <>
        {!!unresolved.length&&<section aria-label="Unconfirmed schedule saves" className="mb-3 rounded-xl bg-sunken p-3 text-[14px]">
          <p className="font-semibold">Not confirmed as saved</p>
          <p className="text-text-2">Review these before scheduling the same message again.</p>
          {unresolved.map(s=><div key={s.id} className="mt-2 flex items-center justify-between gap-2"><span className="min-w-0 truncate font-semibold">{chatName(s.conv, overview) || "Chat "+s.conv.slice(0,8)}</span><Button size="sm" disabled={s.status === "saving"} onClick={()=>setRecovery(s.conv)}>{s.status === "saving" ? "Saving…" : "Review save"}</Button></div>)}
        </section>}
        <ScheduleDialogs key={refresh} page pane="list" onPane={() => {}} conv="" reason="" capture={() => ({ draft: { text: "" }, body: "" })} />
        {recovery&&<ScheduleDialogs key={recovery} reviewOnly pane="create" onPane={pane=>{setRecovery("");if(pane==="list")setRefresh(n=>n+1);}} conv={recovery} reason="" capture={() => ({ draft: { text: "" }, body: "" })} />}
      </>
      : <Empty icon={<IconClock size={24} />} title="Scheduled sending is unavailable on this host." />
      : current === "drafts" ? <DraftsView /> : <Reminders />}
  </section>;
}
