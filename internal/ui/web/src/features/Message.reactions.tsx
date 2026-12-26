// Reactions: sticker chips under a message, inside its column. People's
// marks share one chip per emoji (tap toggles yours). Agent marks stay
// distinct from people's; a shared send can disclose their exact authors.
import { createContext, useContext, useState, type ReactElement, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { Dialog } from "@base-ui/react/dialog";
import { IconMoodPlus } from "@tabler/icons-react";
import type { T } from "../api";
import { useApp } from "../context";
import { reactionScope, useStore } from "../store";
import { EmojiPicker, QuickReactions } from "./Emoji";
import { agentLabel, agentOf, isThreadMsg, type AnyMsg, type Ctx } from "./Message.model";
import { useModal, usePortal } from "../owned";
import { humanReactionOrder, recordReaction } from "../reaction-preferences.mjs";
import { deviceWords } from "./Approvals.words";

export const controlRef = (m: AnyMsg, ctx: Ctx): T.ControlAction =>
  isThreadMsg(m) ? { id: m.id, dir: m.dir } : { conv: ctx.conv, id: m.id, dir: m.dir };

// A signed shared send has one reaction area, but every mutation still names
// the original exact message. Outcome rows override this context.
export const ReactionTargets = createContext<AnyMsg[] | undefined>(undefined);

export function useReactionView(m: AnyMsg, ctx: Ctx) {
  const store = useApp(), targets = useContext(ReactionTargets) || [m];
  const slots = useStore(store, s => s.reactionPending);
  const sources = targets.map(message => {
   const pending = Object.values(slots[reactionScope(controlRef(message, ctx))] || {}).filter(p => store.reactionIsCurrent(p));
   let list = message.reactions || [];
   for (const p of pending) {
    const r = list.find(r => r.emoji === p.change.emoji);
    const by = (r?.by || []).filter(b => b.assistant || b.id !== p.self.id);
    if (!p.change.remove) by.push((r?.by || []).find(b => !b.assistant && b.id === p.self.id) || p.self);
    const next = { emoji: p.change.emoji!, by, mine: !p.change.remove };
    if (r) list = by.length ? list.map(row => row === r ? next : row) : list.filter(row => row !== r);
    else if (by.length) list = [...list, next];
   }
   return { message, list, pending };
  });
  const merged = new Map<string, T.ReactionView>();
  for (const source of sources) for (const reaction of source.list) {
    const row = merged.get(reaction.emoji) || { emoji: reaction.emoji, by: [], mine: false };
    const key = (by: T.Reactor) => JSON.stringify([!!by.assistant, by.id, by.assistant ? by.pid : "", by.assistant ? by.host : "", by.assistant ? by.agent_id : ""]);
    const seen = new Set((row.by || []).map(key));
    for (const by of reaction.by || []) if (!seen.has(key(by))) { row.by!.push(by); seen.add(key(by)); }
    row.mine ||= !!reaction.mine;
    merged.set(row.emoji, row);
  }
  return { list: [...merged.values()], pending: sources.flatMap(source => source.pending), sources };
}

export function useReact(m: AnyMsg, ctx: Ctx) {
  const store = useApp();
  const { sources } = useReactionView(m, ctx);
  return (emoji: string, remove = false) => {
    const selected = remove ? sources.filter(source => source.list.some(r => r.emoji === emoji && r.mine)
      || store.reactionInFlight({ ...controlRef(source.message, ctx), emoji })) : sources.slice(0, 1);
    for (const source of selected) void store.react({ ...controlRef(source.message, ctx), emoji, remove }).then(result => {
      if (result && !remove && !source.list.some(r => r.emoji === emoji && r.mine)) recordReaction(emoji);
    });
  };
}

const reactor = (b: T.Reactor, ctx: Ctx) => {
  if (!b.assistant) return b.label || "Someone";
  const a = agentOf(ctx, b.pid);
  return a ? agentLabel(a, ctx) : (b.agent_id && ctx.names[b.agent_id]) || "An agent";
};

export function Reactions({ m, ctx, can, wide }: { m: AnyMsg; ctx: Ctx; can: boolean; wide: boolean }) {
  const react = useReact(m, ctx);
  const projected = useReactionView(m, ctx);
  const list = humanReactionOrder(projected.list);
  if ((!list.length && !projected.pending.length) || m.deleted) return null;
  return (
    <div data-reactions data-reaction-pending={projected.pending.length ? "true" : undefined} aria-busy={projected.pending.length ? true : undefined} className={"flex flex-wrap items-center gap-x-1.5 " + (wide ? "-mb-1" : "-mb-1.5")}>
      {list.map((r) => {
        const people = (r.by || []).filter((b) => !b.assistant);
        const agents = (r.by || []).filter((b) => b.assistant);
        const names = people.map((b) => reactor(b, ctx)).join(", ");
        return [
          people.length > 0 && (
            <Chip key={r.emoji} mine={!!r.mine} disabled={!can}
              label={r.emoji + " from " + names + (can ? (r.mine ? ". Tap to take yours back" : ". Tap to add yours") : "")}
              onClick={() => react(r.emoji, !!r.mine)}>
              <span className="text-[17px] leading-none">{r.emoji}</span>
              <span className="tnum">{people.length}</span>
            </Chip>
          ),
          ...(projected.sources.length > 1 && agents.length > 1 ? [<AgentReactionChip key={r.emoji + "agents"} emoji={r.emoji} agents={agents} ctx={ctx} />] : agents.map((b) => (
            <Chip key={r.emoji + (b.pid || b.id)} agent disabled label={r.emoji + " from " + reactor(b, ctx) + ", an agent"}>
              <span className="text-[17px] leading-none">{r.emoji}</span>
              <span className="max-w-28 truncate">{reactor(b, ctx)}</span>
            </Chip>
          ))),
        ];
      })}
      {projected.pending.length > 0 && <span role="status" className="text-[14px] text-text-2">Updating your reaction…</span>}
      {can && !wide && <AddReaction m={m} ctx={ctx} wide={wide} />}
    </div>
  );
}

function AgentReactionChip({ emoji, agents, ctx }: { emoji: string; agents: T.Reactor[]; ctx: Ctx }) {
  const portal = usePortal();
  return <Popover.Root>
    <Popover.Trigger data-agent-reaction className="inline-flex h-11 items-center" aria-label={emoji + " from " + agents.length + " agents. Show authors"}>
      <span className="inline-flex h-8 items-center gap-1 rounded-full border-[1.5px] border-agent-ink/40 bg-surface px-2.5 text-[14px] font-bold text-agent-ink"><span className="text-[17px] leading-none">{emoji}</span>{agents.length} agents</span>
    </Popover.Trigger>
    <Popover.Portal container={portal}>
      <Popover.Positioner side="top" sideOffset={6} collisionPadding={12} className="z-50">
        <Popover.Popup className="w-64 max-w-[calc(100vw-24px)] rounded-xl bg-surface p-3 text-ink outline-none stroke shadow-pop">
          <Popover.Title className="font-bold">{emoji} · {agents.length} agents</Popover.Title>
          <ul className="mt-2 max-h-56 overflow-y-auto overscroll-contain" aria-label="Agent reaction authors">{agents.map(by => <li key={by.pid || by.id} className="py-1 text-[14px]" data-reactor={by.id} title={by.agent_id || by.id}><span className="font-semibold">{reactor(by, ctx)}</span><span className="block text-[14px] text-text-2">{deviceWords(by.host || "", ctx.overview)}</span></li>)}</ul>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

// Chip: a 32px sticker inside a 44px-tall target. An emoji can be any colour,
// so every chip is the plain surface and yours has the accent as its edge and
// count (owner, 2026-12-26: a red emoji on an accent fill could not be read).
function Chip({ children, mine, agent, disabled, label, onClick }: { children: ReactNode; mine?: boolean; agent?: boolean; disabled?: boolean; label: string; onClick?: () => void }) {
  const face = "inline-flex h-8 items-center gap-1 rounded-full border-[1.5px] px-2.5 text-[14px] font-bold transition-transform duration-200 ease-out-soft "
    + (mine ? "border-agent-ink bg-surface text-agent-ink [box-shadow:inset_0_0_0_0.5px_var(--an-agent-ink)]" : agent ? "border-agent-ink/40 bg-surface text-agent-ink" : "border-outline/70 bg-surface text-ink");
  if (disabled) return <span data-agent-reaction={agent ? "" : undefined} className="inline-flex h-11 items-center" title={label} aria-label={label} role="img"><span className={face}>{children}</span></span>;
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={mine}
      className="group/chip inline-flex h-11 items-center">
      <span className={face + " group-hover/chip:-translate-y-px group-active/chip:scale-95 motion-reduce:transform-none"}>{children}</span>
    </button>
  );
}

function AddReaction({ m, ctx, wide }: { m: AnyMsg; ctx: Ctx; wide: boolean }) {
  return (
    <ReactPopover m={m} ctx={ctx} wide={wide}
      trigger={<button type="button" aria-label="Add a reaction" title="Add a reaction" className="group/add inline-grid size-11 place-items-center">
        <span className="grid size-8 place-items-center rounded-full border border-hairline bg-surface text-text-2 group-hover/add:bg-sunken"><IconMoodPlus size={17} /></span>
      </button>} />
  );
}

/** ReactPopover: the quick reactions, then the whole picker (or, with all, the
 *  picker at once), anchored to its trigger. */
export function ReactPopover({ m, ctx, trigger, wide, all = false, onDone, onClosed }: { m: AnyMsg; ctx: Ctx; trigger: ReactElement; wide: boolean; all?: boolean; onDone?: () => void; onClosed?: (open: boolean) => void }) {
  const portal = usePortal();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(all);
  const react = useReact(m, ctx);
  const mine = useReactionView(m, ctx).list.filter((r) => r.mine).map((r) => r.emoji);
  const pick = (e: string) => { react(e, mine.includes(e)); setOpen(false); onDone?.(); };
  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setMore(all); }} onOpenChangeComplete={onClosed}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal container={portal}>
        {/* The whole picker takes the height it needs, over the message when there is no room beside it. */}
        <Popover.Positioner side="top" align={wide ? "center" : "start"} sideOffset={6} collisionPadding={12} collisionAvoidance={more ? { side: "shift" } : undefined} className="z-50">
          <Popover.Popup className="max-w-[calc(100vw-24px)] rounded-full outline-none transition-[opacity,scale] duration-200 ease-out-soft data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
            <Popover.Title className="sr-only">React to this message</Popover.Title>
            {more ? <EmojiPicker onPick={pick} onClose={() => setOpen(false)} />
              : <span className="block rounded-full shadow-pop"><QuickReactions onPick={pick} onMore={() => setMore(true)} chosen={mine} /></span>}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** EmojiDialog: the whole picker on its own, for phones (opened from a message's sheet).
 *  Like a sheet, it sits on the keyboard (--an-keyboard): its search opens one. */
export function EmojiDialog({ open, onOpenChange, m, ctx }: { open: boolean; onOpenChange: (o: boolean) => void; m: AnyMsg; ctx: Ctx }) {
  const portal = usePortal();
  const modal = useModal(open);
  const react = useReact(m, ctx);
  const mine = useReactionView(m, ctx).list.filter((r) => r.mine).map((r) => r.emoji);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal="trap-focus">
      <Dialog.Portal container={portal}>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/40 transition-opacity duration-[120ms] data-[ending-style]:opacity-0" />
        <Dialog.Popup {...modal} className="fixed bottom-[calc(var(--an-keyboard,0px)_+_12px)] left-1/2 z-50 -translate-x-1/2 outline-none transition-[opacity,translate] duration-[140ms] ease-out-soft data-[ending-style]:opacity-0 motion-reduce:transition-opacity">
          <Dialog.Title className="sr-only">Choose a reaction</Dialog.Title>
          <EmojiPicker onPick={(e) => { react(e, mine.includes(e)); onOpenChange(false); }} onClose={() => onOpenChange(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
