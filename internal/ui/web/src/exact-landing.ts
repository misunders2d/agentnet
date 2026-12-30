// Review, reminders and conversation links bind an exact destination. Show its chat
// header now, but keep the prior visit and draft intact until one local
// read proves the requested audience, message or topic. No history refresh.
import type { Api, T } from "./api";
import type { MessageLanding, Open, State, View } from "./store.types";

type Destination = NonNullable<Open>;
type Binding = { open: Destination; row?: T.UnreadRow; topic?: string };

function checkRow(view: View, row: T.UnreadRow, self?: string) {
  const message = view.messages?.find(m => m.id === row.id && m.dir === row.dir);
  const chat = row.kind === "chat", dm = message as T.DMMessage | undefined;
  const author = chat ? dm?.send_group_author || dm?.claimed_key
    : (message as T.Message | undefined)?.from_key || (row.dir === "out" ? self : undefined);
  if (!message || message.deleted || (dm?.lid || message.id) !== row.lid ||
    (chat ? author !== row.author || (dm?.topic || "") !== (row.topic || "")
      : (view as T.Thread).peer !== row.peer || !!author && author !== row.author))
    throw Error("That unread message changed or is no longer available here. Refresh Review and choose it again.");
}

function checkLink(view: View, { open, topic }: Binding) {
  if (open.kind === "dm") {
    const dm = view as T.DMThread;
    if (dm.frozen || (topic !== "main" && !dm.topics?.some(t => t.id === topic)) ||
        (topic === "main" && (dm.role === "visitor" || dm.role === "human_guest") && !dm.main_topic))
      throw Error("That exact topic is not available on this device.");
  } else {
    const thread = view as T.Thread;
    if (thread.topic?.id !== open.id || !thread.messages?.some(m => m.id === open.id && !m.deleted))
      throw Error("That exact conversation root is not available on this device.");
  }
}

/** The host answered with another chat than the one asked for. */
export class MovedChat extends Error {
  readonly to: string;
  readonly view: T.DMThread;
  constructor(view: T.DMThread) {
    super("This conversation is part of another chat now.");
    this.to = view.id;
    this.view = view;
  }
}

function requireRecipient(view: T.DMThread) {
  if (!view.peer && view.kind !== "group") throw Error("This chat’s recipient is unavailable. Try again.");
  return view;
}

/** Read one conversation. The DMs of a person who recovered their account are
 *  one chat under one id, and a read of any other of them answers with that
 *  one. It is refused here, so it is never remembered, shown or written in as
 *  the chat that was asked for. A reply's id answers with its own thread. */
async function readView(api: Api, o: Destination): Promise<View> {
  if (o.kind !== "dm") return api.thread(o.id);
  const view = requireRecipient(await api.dm(o.id));
  if (view.id !== o.id) throw new MovedChat(view);
  return view;
}

// A press may prefetch the same view an open needs. A deliberate retry
// always starts a new read. Only the newest read can prove success or failure.
export function viewRequests(cached: (id: string) => View | undefined) {
  const inFlight = new Map<string, { result: Promise<View>; seq: number }>();
  const latest = new Map<string, Promise<View>>();
  let sequence = 0;
  return {
    get sequence() { return sequence; },
    latest: (id: string) => latest.get(id),
    detach(id: string) { inFlight.delete(id); },
    forget(id: string) { if (!inFlight.has(id)) latest.delete(id); },
    read(api: Api, o: Destination, fresh = false) {
      const joined = !fresh && inFlight.get(o.id);
      if (joined) return joined;
      const result = readView(api, o);
      const request = { result, seq: ++sequence };
      inFlight.set(o.id, request);
      latest.set(o.id, result);
      // Stop taking joiners first. Existing consumers see the refusal
      // before its identity retires. Older reads never regain ownership.
      void result.finally(() => {
        if (inFlight.get(o.id) === request) inFlight.delete(o.id);
      }).catch(() => {
        if (latest.get(o.id) === result && !cached(o.id)) latest.delete(o.id);
      });
      return request;
    },
  };
}

/** An outage leaves the saved view usable. A missing or moved chat no
 *  longer owns that editor, even when it was prefetched just before opening. */
export function failedOpen(s: State, o: Destination, e: unknown, waiting: boolean): Partial<State> {
  const movedOpen = e instanceof MovedChat ? e.to : "";
  const goneOpen = (e as { status?: number } | null)?.status === 404;
  if (s.views[o.id] && !movedOpen && !goneOpen) return {};
  const views = { ...s.views };
  delete views[o.id];
  return { views, dm: null, thread: null, pending: null, failedOpen: waiting ? null : o, movedOpen, goneOpen };
}

/** No conversation: what closing one leaves. */
export const nothingOpen = { open: null, pending: null, failedOpen: null, dm: null, thread: null, typing: null, readVisit: null, groupContextPending: "" };

/** A chat with nothing loaded is not kept behind Outbox or a newer destination:
 *  its late answer only fills the cache and never takes the screen back. */
export function leaveUnloaded(s: State, leave: () => void): Partial<State> {
  if (!s.open || s.views[s.open.id]) return {};
  leave();
  return nothingOpen;
}

const DELETED = "That message was deleted.";
export const deletedMessage = new Error(DELETED);
const movedMessage = new Error("This message’s chat is part of another chat now. It can’t be opened from here.");

/** A message was asked for in a chat that is part of another one now. That chat
 *  opens for it only when the chat list has it and it holds that very message. */
export function checkMoved(s: State, view: View, holds: boolean) {
  if (!holds || (view as T.DMThread).frozen || !s.overview?.dms?.some(d => d.id === view.id)) throw movedMessage;
}

/** Follow a tap. A deletion this device already recorded is the answer: the
 *  list stays where it is and nothing opens. */
export function startLanding(s: State, target: MessageLanding["target"], deleted: boolean): Partial<State> {
  const back = target.reminder && s.tab === "outbox" ? { tab: s.tab, section: s.section } : undefined;
  return { ...(deleted ? {} : { tab: "chats" as const }), messageLanding: { target, back, opening: !!target.reminder && !deleted, busy: !deleted, error: deleted ? DELETED : "", deleted, returned: deleted } };
}

/** A reminder that did not open puts its Outbox list back, unless the chat it
 *  belongs to is shown: that chat is useful without the message. A deletion
 *  always goes back, so nobody lands in another conversation because of it. */
export function failedLanding(s: State, error: string, e: unknown): Partial<State> {
  const deleted = e === deletedMessage;
  const landing = s.messageLanding!, conv = landing.target.context?.conv;
  const back = !deleted && conv && s.open?.id === conv && s.views[conv] ? undefined : landing.back;
  // A recovered chat or device reply is cached under its current root.
  // Remember the original reminder too, independently of the dismissible notice.
  const tombstone = deleted && landing.target.reminder
    ? { deletedReminders: new Map(s.deletedReminders).set(landing.target.id, conv || "") } : {};
  return { ...back, ...tombstone, messageLanding: { ...landing, busy: false, opening: false, error, deleted, final: e === movedMessage, returned: !!back } };
}

export function exactLanding(d: {
  alive: () => boolean;
  get: () => State;
  set: (patch: Partial<State>) => void;
  errorText: (error: unknown) => string;
  resolve: (target: MessageLanding["target"], current: () => boolean, automatic: boolean) => Promise<void>;
  api: () => Api;
  cached: (id: string) => View | undefined;
  self: () => string | undefined;
  publish: () => void;
  enter: (binding: Binding, view: View) => void;
}) {
  let messageRefresh: { target: MessageLanding["target"]; again: boolean; manual: boolean; promise: Promise<void> } | null = null;
  let pending: Binding | undefined;
  let shown: { source: State; value: State } | undefined;
  const clear = () => { pending = shown = undefined; };
  return {
    // A device reply may be absent from the topic list. Its original sender
    // identifies the incoming pane until the actual thread verifies the peer.
    reminder(id: string, conv?: string, knownPeer?: string, from?: string, self?: string): Destination {
      if (conv) return { kind: "dm", id: conv };
      return { kind: "thread", id, peer: knownPeer || (from === self ? undefined : from) };
    },
    requireRecipient,
    get messageRequest() { return messageRefresh && messageRefresh.target === d.get().messageLanding?.target ? messageRefresh.promise : undefined; },
    recoveryTarget() {
      // A pre-disconnect lookup can still be in flight. As for retryOpen,
      // retire its identity so it cannot navigate after the new response.
      const m = d.get().messageLanding;
      if (m?.target.context?.conv && !m.target.reminder && m.busy)
        d.set({ messageLanding: { ...m, target: { ...m.target } } });
      return d.get().messageLanding?.target;
    },
    recoveryFailed(target: MessageLanding["target"] | undefined, error: unknown) {
      // A failed overview skips the final retry. Release only the retired
      // lookup's replacement, never a newer tap or a retry already running.
      const m = d.get().messageLanding;
      if (d.alive() && target?.context?.conv && !target.reminder && m?.target === target && m.busy && !this.messageRequest)
        d.set(failedLanding(d.get(), d.errorText(error), error));
    },
    retryMessage(automatic = false, asked = false): Promise<void> {
      const landing = d.get().messageLanding;
      if (!landing || !d.alive() || landing.deleted || landing.final || landing.returned && !asked) return Promise.resolve();
      if (messageRefresh?.target === landing.target) {
        messageRefresh.again = true;
        messageRefresh.manual ||= !automatic;
        return messageRefresh.promise;
      }
      const run = { target: landing.target, again: false, manual: !automatic, promise: Promise.resolve() };
      const current = () => d.alive() && d.get().messageLanding?.target === run.target;
      run.promise = Promise.resolve().then(async () => {
        do {
          run.again = false;
          if (!current()) return;
          const pendingAutomatic = !run.manual;
          run.manual = false;
          d.set({ messageLanding: { ...d.get().messageLanding!, returned: false, opening: !pendingAutomatic && !!run.target.reminder, busy: true, error: "" } });
          try { await d.resolve(run.target, current, pendingAutomatic); }
          catch (e) { if (current()) d.set(failedLanding(d.get(), d.errorText(e), e)); }
        } while (current() && run.again && !d.get().messageLanding?.deleted && !d.get().messageLanding?.final && !d.get().messageLanding?.returned);
      }).finally(() => { if (messageRefresh === run) messageRefresh = null; });
      messageRefresh = run;
      return run.promise;
    },
    get active() { return !!pending; },
    get review() { return !!pending?.row; },
    cancel(publish = true) { if (pending) { clear(); if (publish) d.publish(); } },
    present(s: State): State {
      const landing = s.messageLanding;
      const open = pending?.open ?? (landing?.opening && landing.busy ? landing.target.reminder : undefined);
      if (!open) { shown = undefined; return s; }
      if (shown?.source === s) return shown.value;
      const value: State = { ...s, verifying: true, open, pending: open, tab: "chats", dm: null, thread: null, typing: null };
      shown = { source: s, value };
      return value;
    },
    async retry() {
      if (!pending) return;
      const binding = { ...pending, open: { ...pending.open } };
      clear();
      await this.start(binding);
    },
    async start(binding: Binding) {
      const { open, row } = binding;
      if (row && pending?.row && pending.row.key === row.key && pending.open.id === open.id && pending.open.focus === open.focus) return false;
      pending = binding;
      shown = undefined;
      d.publish();
      let view: View;
      try {
        view = open.kind === "dm" ? requireRecipient(await d.api().dm(open.id)) : await d.api().thread(open.id);
        if (pending !== binding) return false;
        if (view.id !== open.id) throw Error("That exact conversation is not available on this device.");
        const cached = d.cached(open.id);
        if (cached && typeof view.seq === "number" && (cached.seq || 0) > view.seq) view = cached;
        if (row) checkRow(view, row, d.self());
        else checkLink(view, binding);
      } catch (e) {
        if (pending !== binding) return false;
        clear();
        d.publish();
        throw e;
      }
      clear();
      d.enter(binding, view);
      return true;
    },
  };
}
