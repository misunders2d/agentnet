import type { Api, T } from "../api";
import type { Draft, StagedFile } from "../store";

export interface ScheduleAttempt {
  readonly payload: Readonly<T.ScheduleDraft>;
  readonly draft: Draft;
  readonly files: StagedFile[];
}

export function scheduleReason(s: {supported?: boolean; conv: string; ordinary: boolean; frozen?: boolean; visitor?: boolean; newTopic?: boolean; missing?: boolean; followup?: boolean; fileReason?: string}) {
  if (!s.supported) return "Scheduled sending is unavailable on this host.";
  if (!s.conv || !s.ordinary || s.followup) return "Only ordinary messages to a human chat can be scheduled; questions, tasks, answers and follow-ups cannot.";
  if (s.frozen) return "Sending is paused in this chat.";
  if (s.visitor) return "Visitors cannot schedule ordinary messages here.";
  if (s.newTopic) return "Open an existing topic or Main before scheduling.";
  if (s.missing) return "The selected topic or reply is unavailable. Your draft is kept.";
  return s.fileReason || "";
}

export function localScheduleTime(date = new Date(Date.now() + 3600000)) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}
// Keep the local wall-clock parts explicit; do not normalize a mistyped day or
// a DST gap into a different send time without the sender noticing.
export function scheduleSummary(local: string) {
  const date = new Date(local);
  if (!Number.isFinite(date.getTime()) || !/(Z|[+-]\d\d:\d\d)$/.test(local) && localScheduleTime(date) !== local) return "Choose a valid local date and time.";
  return date.toLocaleString([], {dateStyle:"medium",timeStyle:"short"}) + " · UTC" +
    (date.getTimezoneOffset() <= 0 ? "+" : "−") +
    String(Math.floor(Math.abs(date.getTimezoneOffset()) / 60)).padStart(2,"0") + ":" +
    String(Math.abs(date.getTimezoneOffset()) % 60).padStart(2,"0");
}
export function scheduleDue(local: string, now = Date.now()) {
  const time = new Date(local).getTime();
  if (!Number.isFinite(time) || time <= now || !/(Z|[+-]\d\d:\d\d)$/.test(local) && localScheduleTime(new Date(time)) !== local) throw Error("Choose a valid date and time in the future.");
  return new Date(time).toISOString();
}
export function captureSchedule(id: string, conv: string, body: string, draft: Draft, due: string, timezone: string, audience: T.ScheduledAudience): ScheduleAttempt {
  scheduleDue(due);
  if (!body.trim() && !draft.files?.length) throw Error("Write a message or choose a file first.");
  const approved = Object.freeze({...audience, persons:Object.freeze([...(audience.persons || [])]), pids:Object.freeze([...(audience.pids || [])])}) as unknown as T.ScheduledAudience;
  const files = Object.freeze((draft.files || []).map(f => Object.freeze({...f}))) as unknown as StagedFile[];
  const captured = Object.freeze({...draft, files});
  const payload = Object.freeze({id,conv,body,topic:draft.topic || "",reply_to:draft.replyTo,quote:draft.replyTo,due,timezone,audience:approved});
  return Object.freeze({payload,draft:captured,files});
}

// Staging handles are single-use even when POST refuses or its response is lost.
// Keep actual Files and restage them for every same-ID confirmation. Browser
// hosts use in-process handles, as in the existing ordinary Composer send.
export async function submitSchedule(api: Pick<Api,"stage"|"createSchedule"|"discard">, attempt: ScheduleAttempt) {
  const staged: unknown[] = [];
  try { for (const f of attempt.files) staged.push(await api.stage(f.file)); }
  catch (e) {
    const ids = staged.filter((s): s is string => typeof s === "string");
    if (ids.length) await api.discard(ids).catch(() => {});
    throw e;
  }
  const row = await api.createSchedule({...attempt.payload, ...(staged.length ? {files:staged as string[]} : {})});
  if (row.id !== attempt.payload.id) throw Error("The saved schedule could not be confirmed.");
  return row;
}

// Where a waiting message is, in the person's words. The server sends what it
// holds with every device off; until it has a change, the earlier version counts.
export const scheduleHeld = "The server sends it on time, even if your devices are off.";
export const scheduleNote = "Messages saved to the server go out on time, even if your devices are off.";
export function scheduleWaiting(row: Pick<T.ScheduledSend,"state" | "sync">) {
  return row.sync === "cancelling" || row.state !== "sent" && row.state !== "cancelled";
}
export function scheduleStanding(row: Pick<T.ScheduledSend,"state" | "sync" | "due">, now = Date.now()) {
  if (row.sync === "cancelling") return {label:"Cancelling…",detail:"Not cancelled yet: it can still be sent until this device is online."};
  if (row.state !== "pending") return {label:"",detail:""};
  switch (row.sync) {
  case "server": return {label:Date.parse(row.due) <= now + 2000 ? "Sending…" : "",detail:scheduleHeld};
  case "saving": return {label:"Not saved to the server yet",detail:"Keep this device online until it is saved. An earlier version can still be sent."};
  case "device": return {label:"Only on this device",detail:"The server does not have it yet. This device must be on and online to send it."};
  }
  return {label:"",detail:""};
}

// Invoke the existing clearSent guard only for the captured topic and actual
// unchanged File objects. Its text/reply guards preserve edits made meanwhile.
export function unchangedScheduledFiles(current: Draft, attempt: ScheduleAttempt) {
  if ((current.topic || "") !== (attempt.draft.topic || "") || !!current.newTopic !== !!attempt.draft.newTopic) return null;
  return attempt.files.filter(f => current.files?.some(now => now.key === f.key && now.file === f.file));
}
export function scheduleEdit(row: T.ScheduledSend, body: string, due: string, timezone: string, removeFiles: boolean, audience?: T.ScheduledAudience): T.ScheduleDraft {
  scheduleDue(due);
  if (!body.trim() && (removeFiles || !row.files?.length)) throw Error("Include a message or keep an attachment.");
  return {id:row.id,rev:row.rev,conv:row.conv,topic:row.topic,body,reply_to:row.reply_to,quote:row.quote,due,timezone,
    ...(removeFiles ? {files:[]} : {}), ...(audience ? {audience} : {})};
}
export function scheduleRefused(error: unknown) {
  const e = error as {code?:string;message?:string};
  return ["scheduled_id_conflict","scheduled_stale","scheduled_audience"].includes(e?.code || "") ||
    /^(The scheduled message (ID already names different content|changed; review it again|is unavailable or could not be saved)|The approved audience)/i.test(e?.message || "");
}

export function clearScheduledDraft(current: Draft, attempt: ScheduleAttempt): Draft {
  const unchanged=unchangedScheduledFiles(current,attempt);
  if(unchanged===null)return current;
  const keys=new Set(unchanged.map(f=>f.key));
  const next={...current,files:(current.files || []).filter(f=>!keys.has(f.key))};
  if(current.text===attempt.draft.text){next.text="";if(current.agent===attempt.draft.agent)next.agent=undefined;}
  // The same reply and quote (MEL-905); a newer selection on that message stays.
  if(current.replyTo===attempt.draft.replyTo&&JSON.stringify(current.quote||null)===JSON.stringify(attempt.draft.quote||null)){next.replyTo=undefined;next.quote=undefined;}
  return next;
}
