// Notifications: off until the person turns them on here. An alert says
// locally selected native text; closed-page browser push stays generic. Each chat can be
// muted from its own menu; chats notify by default once alerts are on.
import { useEffect, useRef, useState } from "react";
import type { T } from "../api";
import type { AndroidConnectionStatus, AndroidNotificationStatus } from "../host";
import { useApp } from "../context";
import { useStore } from "../store";
import { Card, GroupLabel, Hint, PageHead, Skeleton, Toggle } from "./Settings.parts";
import { WindowsNotificationSound } from "./Settings.sound";

const permission = () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

export function notifySummary(n: T.NotifyView | undefined): string {
  if (!n || !n.available) return "Unavailable";
  return n.enabled ? "On" : "Off";
}

// Read Android's current grant and channel state on visibility changes; never
// change the OS permission while merely rendering settings.
function useNativeNotificationStatus() {
  const android = useApp().host.android;
  const [status, setStatus] = useState<AndroidNotificationStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useRef(0);
  const apply = (value: AndroidNotificationStatus) => {
    read.current++;
    setFailed(false);
    setStatus(value);
  };
  useEffect(() => {
    if (!android) return;
    let alive = true;
    const refresh = () => {
      const ticket = ++read.current;
      void android.notificationStatus().then(v => {
        if (alive && ticket === read.current) apply(v);
      }, () => {
        if (alive && ticket === read.current) { setStatus(null); setFailed(true); }
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const off = android.onVisibility(refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); off(); };
  }, [android]);
  return [android ? status : undefined, apply, failed] as const;
}

export function NotificationSummary({ n }: { n: T.NotifyView | undefined }) {
  const [status, , failed] = useNativeNotificationStatus();
  if (n?.enabled && status !== undefined) return <>{failed ? "Unavailable" : status === null ? "Checking…" : status.granted ? "On" : "Blocked by Android"}</>;
  return <>{notifySummary(n)}</>;
}

export function NotificationsSection({ titleRef }: { titleRef?: React.Ref<HTMLHeadingElement> }) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const head = <PageHead title="Notifications" titleRef={titleRef} lead={<>When someone writes, or an agent you brought in answers, this device can notify you. {o?.notify?.sound ? "Windows controls banners and lock-screen visibility." : "Your operating system controls sound, vibration and lock-screen visibility."}</>} />;
  if (!o) return <>{head}<Skeleton /></>;
  const n = o.notify;
  if (!n) return <>{head}<Card className="p-4"><p>Notifications aren’t available in this AgentNet.</p></Card><AndroidConnection /><Typing /></>;
  return <>{head}<NotifyBody n={n} /><AndroidConnection /><Typing /></>;
}

// Typing (MEL-528): whether this device tells people when you're typing,
// and shows when they are. Kept on this device only; it never carries
// what is typed, and an agent's work is shown on its request, apart.
function Typing() {
  const store = useApp();
  const seq = useStore(store, (s) => s.overview?.seq);
  const [prefs, setPrefs] = useState<T.TypingPreferences | null>(null);
  const [state, setState] = useState<"" | "busy" | "saved" | "failed" | "unavailable">("");
  const saving = useRef(false); // a read that lands while a change is saved doesn't undo it on screen
  useEffect(() => {
    let alive = true;
    store.api.typing({}).then((v) => { if (alive && !saving.current) setPrefs(v.preferences); }, () => { if (alive && !saving.current) setState("unavailable"); });
    return () => { alive = false; };
  }, [seq]);
  const set = async (next: T.TypingPreferences) => {
    const before = prefs;
    saving.current = true;
    setPrefs(next);
    setState("busy");
    try {
      await store.api.typingPreferences(next);
      setState("saved");
    } catch {
      setPrefs(before);
      setState("failed");
    }
    saving.current = false;
  };
  if (state === "unavailable") return null;
  return (
    <section aria-labelledby="notify-typing" className="mt-6">
      <GroupLabel id="notify-typing">Typing</GroupLabel>
      <Card className="divide-y divide-hairline">
        {([["send", "Share when I’m typing", "People in the chat see “typing…” while you write. Never what you write."],
          ["show", "Show when people are typing", "You see “typing…” when someone in the chat is writing."]] as const).map(([k, label, hint]) => (
          <div key={k} className="flex min-h-16 items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{label}</p>
              <Hint>{hint}</Hint>
            </div>
            <Toggle label={label} checked={!!prefs?.[k]} disabled={!prefs || state === "busy"} onChange={(on) => prefs && void set({ ...prefs, [k]: on })} />
          </div>
        ))}
      </Card>
      <Hint className="mt-2 px-1" >
        <span role="status">{state === "saved" ? "Saved on this device. " : state === "failed" ? "Not saved. Try again. " : ""}</span>
        For this device in this workspace. Your agents’ work shows on each request, apart from this.
      </Hint>
    </section>
  );
}

function AndroidSettingsButton({ label, open, failure }: { label: string; open?: () => Promise<{ opened: boolean }>; failure: string }) {
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");
  const android = useApp().host.android;
  useEffect(() => android?.onVisibility(visible => {
    if (visible !== false) setState(old => old === "failed" ? "idle" : old);
  }), [android]);
  if (!open) return <Hint className="mt-2">{failure}</Hint>;
  const show = async () => {
    setState("opening");
    try { setState((await open()).opened ? "idle" : "failed"); }
    catch { setState("failed"); }
  };
  return <>
    <button type="button" className="mt-2 rounded-lg border border-hairline px-3 py-2 font-semibold" disabled={state === "opening"} onClick={() => void show()}>
      {state === "opening" ? "Opening " + label + "…" : label}
    </button>
    {state === "failed" && <p role="alert" className="mt-2 text-danger">{failure}</p>}
  </>;
}

function NotifyBody({ n }: { n: T.NotifyView }) {
  const store = useApp();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [intent, setIntent] = useState<{ source: T.NotifyView; patch: Partial<T.NotifyView>; phase: "permission" | "saving" | "checking" } | null>(null);
  // A new authoritative preference wins. Unrelated overview refreshes retain
  // this exact shared DTO, so they cannot undo an unfinished local choice.
  const shown = intent?.source === n && intent.phase !== "permission" ? { ...n, ...intent.patch } : n;
  useEffect(() => { if (intent?.phase === "checking" && intent.source !== n) setIntent(null); }, [n, intent]);
  const iphone = !n.native && /iPhone|iPad/.test(navigator.userAgent) && !matchMedia("(display-mode: standalone)").matches;
  const android = store.host.android;
  const [nativeStatus, setNativeStatus, statusFailed] = useNativeNotificationStatus();
  const nativeGranted = nativeStatus?.granted ?? (android ? null : undefined);
  const blocked = android ? nativeGranted === false : !n.native && permission() === "denied";
  const channel = nativeStatus?.channel;
  const channelQuiet = channel && channel.importance > 0 && (channel.importance < 3 || !channel.sound || !channel.vibration);
  const check = async () => {
    setBusy(true);
    try { await store.refetch(); }
    finally { setBusy(false); }
  };

  // Turning on asks the browser first, from this click: its own question
  // needs one. A computer's own alerts ask nothing.
  const turn = async (on: boolean) => {
    if (saving.current || intent) return;
    saving.current = true;
    setBusy(true);
    setIntent({ source: n, patch: { enabled: on }, phase: on && (android || !n.native) ? "permission" : "saving" });
    try {
      if (on && android) {
        try {
          const status = await android.requestNotifications();
          setNativeStatus(status);
          const { granted } = status;
          if (!granted) {
            store.toast(status.app_granted && status.channel?.importance === 0
              ? "Allow Chat activity in Android settings to receive alerts."
              : "Allow notifications in Android settings to receive alerts.", "error");
            setIntent(null); return;
          }
        } catch { store.toast("Android could not enable notifications. Try again.", "error"); setIntent(null); return; }
      }
      if (on && !n.native) {
        const p = typeof Notification === "undefined" ? "denied" : await Notification.requestPermission();
        if (p !== "granted") { store.toast("The browser didn’t allow notifications. Everything else works without them.", "error"); setIntent(null); return; }
      }
      setIntent({ source: n, patch: { enabled: on }, phase: "saving" });
      const result = await store.run((a) => a.notify(on ? "enable" : "disable"), on ? "Notifications are on." : "Notifications are off.");
      setIntent(result ? { source: n, patch: { enabled: on }, phase: "checking" } : null);
    } catch {
      setIntent(null); store.toast("Could not request notification permission. Try again.", "error");
    } finally { saving.current = false; setBusy(false); }
  };

  const preview = async (value: "" | "full" | "sender" | "hidden") => {
    if (saving.current || intent) return;
    saving.current = true;
    setBusy(true);
    setIntent({ source: n, patch: { preview: value }, phase: "saving" });
    try {
      const result = await store.run((a) => a.notify("preview", { preview: value }), "Message preview preference saved.");
      setIntent(result ? { source: n, patch: { preview: value }, phase: "checking" } : null);
    } finally { saving.current = false; setBusy(false); }
  };

  if (!n.available) return <Card className="p-4"><p>{iphone ? "On iPhone, add AgentNet to your Home Screen first, then turn them on there." : n.reason || "Notifications aren’t available here."}</p></Card>;

  return (
    <div className="space-y-6">
      <Card className="p-4">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{n.native && !store.host.android ? "Alerts on this computer" : "Notifications on this device"}</p>
            <Hint>{store.host.android ? "Android shows alerts while AgentNet is connected. First consent also requests a background connection unless you already chose a setting below." : n.native ? "Shown while AgentNet runs here, even with this page closed." : "Your browser shows them, even with this page closed."}</Hint>
          </div>
          <Toggle label="Notifications" checked={shown.enabled && !blocked} disabled={busy || !!intent || (!!android && nativeGranted === null) || (!android && blocked && !n.enabled)} onChange={turn} />
        </div>
        {android && statusFailed && <Hint className="mt-3">Could not read Android alert settings. Reopen this panel to check again.</Hint>}
        {blocked && <Hint className="mt-3">{android && nativeStatus?.app_granted && channel?.importance === 0 ? "Chat activity notifications are blocked in Android settings." : `Notifications are blocked in ${android ? "Android settings" : "this browser’s settings"}.`} {!android && "Everything else works without them."}</Hint>}
        {android && channelQuiet && <Hint className="mt-3">
          {channel.importance < 3 ? "Chat activity is set to silent in Android. " : !channel.sound ? "Chat activity sound is off in Android. " : ""}
          {!channel.vibration ? "Chat activity vibration is off in Android. " : ""}
          Keep this choice or change it in Android notification settings. Android’s sound mode and Do Not Disturb also control alerts.
        </Hint>}
        {android && <AndroidSettingsButton label="Android notification settings" open={android.notificationSettings}
          failure="Open Android Settings → Apps → AgentNet → Notifications → Chat activity channel." />}
        {n.pending && <Hint className="mt-3">Your server is told about this change when this page reconnects.</Hint>}
        {intent && <p role="status" className="mt-3 text-sm text-muted">{intent.phase === "permission" ? "Waiting for notification permission…" : intent.phase === "checking" ? "Notification preference saved; checking current state…" : "Saving notification preference…"}</p>}
        {intent?.phase === "checking" && <button type="button" className="mt-2 underline" disabled={busy} onClick={() => void check()}>
          {busy ? "Checking notification status…" : "Check notification status"}
        </button>}
      </Card>
      <NotificationPreviewControl n={shown} busy={busy || !!intent} onChange={value => void preview(value)} />
      {n.sound && <WindowsNotificationSound />}
      <Hint className="px-1">Chats notify you unless muted. Use Mute in the chat’s menu to keep it quiet.</Hint>
    </div>
  );
}

/** Pure presentation: privacy changes never request permission or enable alerts. */
export function NotificationPreviewControl({ n, busy, onChange }: {
  n: T.NotifyView; busy: boolean; onChange: (value: "" | "full" | "sender" | "hidden") => void;
}) {
  if (!n.native) return <p className="px-1 text-[14px] text-muted">Browser notifications while the page is closed always hide message content.</p>;
  const names: Record<string, string> = { full: "Full message preview", sender: "Sender only", hidden: "Hidden" };
  if (!n.preview_default || !names[n.preview_default]) return null;
  return <section className="rounded-xl border border-hairline p-4">
    <label htmlFor="notification-preview" className="block font-semibold">Message previews</label>
    <select id="notification-preview" className="mt-2 min-h-11 w-full rounded-lg border border-hairline bg-surface px-3" value={n.preview || ""} disabled={busy}
      onChange={e => onChange(e.currentTarget.value as "" | "full" | "sender" | "hidden")}>
      <option value="">Default ({names[n.preview_default]})</option>
      <option value="full">Full message preview</option>
      <option value="sender">Sender only</option>
      <option value="hidden">Hidden</option>
    </select>
    <p className="mt-2 text-[14px] text-muted">Full shows the sender and current message text. Sender hides the text. Hidden omits names and message text, while keeping fixed activity, reminder, decision or security notices. This choice stays on this device in this workspace and does not turn notifications on.</p>
    <p className="mt-2 text-[14px] text-muted">Previews may appear on a lock screen or remain in notification history. Your operating system controls that visibility. On macOS, clicking the current native banner does not open AgentNet.</p>
  </section>;
}

type ConnectionError = "permission" | "refused" | "service" | { on: boolean; message: string };

/** Android connection lifetime is explicit; the notification carries a Stop action. */
function AndroidConnection() {
  const store = useApp(), android = store.host.android;
  const notificationsEnabled = useStore(store, s => s.overview?.notify?.enabled);
  const [status, setStatus] = useState<AndroidConnectionStatus | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState<ConnectionError | null>(null);
  const write = useRef<object | null>(null), read = useRef(0);
  const refreshCurrent = useRef<(() => void) | null>(null);
  // Resume and service callbacks report current state, not a new attempt.
  // A stopped service can still be the result of a failed start.
  const apply = (v: AndroidConnectionStatus, enabling = false) => {
    setStatus(v);
    setReadFailed(false);
    setError(previous => {
      if (previous && typeof previous === "object") return v.enabled === previous.on ? null : previous;
      if (v.enabled) return null;
      if (enabling && v.app_notifications === false) return "permission";
      if (previous === "permission" && v.app_notifications !== true) return previous;
      if (v.service === "failed") return "service";
      if (enabling) return "refused";
      return previous === "permission" ? null : previous;
    });
  };
  useEffect(() => {
    if (!android) return;
    let alive = true;
    const refresh = () => {
      if (write.current) return;
      const ticket = ++read.current;
      const failed = () => {
        if (alive && ticket === read.current) { setStatus(null); setReadFailed(true); }
      };
      void android.connection().then(v => {
        if (typeof v?.enabled !== "boolean") return failed();
        if (alive && ticket === read.current) apply(v);
      }, failed);
    };
    refreshCurrent.current = refresh;
    const off = android.onVisibility(visible => { if (visible !== false) refresh(); });
    const offService = android.onConnectionChange?.(() => refresh());
    return () => { alive = false; read.current++; write.current = null; refreshCurrent.current = null; off(); offService?.(); };
  }, [android]);
  useEffect(() => { refreshCurrent.current?.(); }, [android, notificationsEnabled]);
  if (!android) return null;
  const turn = async (on: boolean) => {
    if (write.current || !status) return;
    const work = {};
    write.current = work; read.current++;
    setPending(on); setError(null);
    try {
      const result = await android.setConnection(on);
      if (write.current === work) apply(result, on);
    } catch (e) {
      if (write.current === work) setError({ on, message: e instanceof Error ? e.message : "Could not change the background connection." });
    } finally {
      if (write.current === work) { write.current = null; setPending(null); refreshCurrent.current?.(); }
    }
  };
  const service = status?.service;
  const startFailure = "Android couldn’t start the service. Check App info and try turning it on again.";
  const alert = error === "permission" ? "Connection stayed off. Allow app notifications in Android settings and try again."
    : error === "refused" ? "Connection stayed off. Check Android app permissions and try again."
    : error === "service" ? (service === "failed" ? null : startFailure)
    : error?.message;
  const serviceText = !status ? (readFailed ? "" : "Checking background connection…")
    : service === "failed" ? (status.enabled
      ? "The switch is on, but Android couldn’t start the service. Turn it off and on to retry."
      : startFailure)
    : !status.enabled ? "Background connection is off. Messages may wait until you reopen AgentNet."
    : service === "starting" ? "Starting the background service…"
    : service === "active" ? "Background service is running. Delivery also depends on network access and Android."
    : service === "stopped" ? "The switch is on, but the service stopped. Turn it off and on to retry."
    : "The switch is on. Service status is unavailable.";
  return <section className="mt-6"><GroupLabel>Connection</GroupLabel><Card className="p-4">
    <div className="flex items-center gap-3"><div className="min-w-0 flex-1">
      <p className="font-semibold">Stay connected in the background</p>
      <Hint>Keep receiving messages with the screen locked or while using other apps. After a force stop, reopen AgentNet.</Hint>
    </div><Toggle label="Background connection" checked={pending ?? !!status?.enabled} disabled={pending !== null || !status} onChange={turn} /></div>
    {pending !== null ? <p role="status" className="mt-2 text-sm text-muted">Changing background connection…</p>
      : serviceText && <p role="status" className={service === "failed" ? "mt-2 text-danger" : "mt-2 text-sm"}>{serviceText}</p>}
    {alert && <p role="alert" className="mt-2 text-danger">{alert}</p>}
    {readFailed && <div role="alert" className="mt-2 text-danger">Could not read current Android settings.{" "}
      <button type="button" className="underline" onClick={() => { setReadFailed(false); refreshCurrent.current?.(); }}>Retry connection check</button>
    </div>}
    <div className="mt-3 border-t border-hairline pt-3">
      {status && <div role="status">
        <p className={status.restricted ? "font-semibold text-danger" : "font-semibold"}>
          {status.restricted ? "Android restricts background activity. Messages may wait until you reopen AgentNet."
            : status.restricted === false ? "Android reports no background restriction." : "Android background restriction status is unavailable."}
        </p>
        {status.ignoring_optimizations !== undefined && <Hint>{status.ignoring_optimizations
          ? "Battery optimization is off for AgentNet."
          : "Battery optimization is on. Android may delay messages while idle."}</Hint>}
      </div>}
      <Hint>{status?.restricted ? "In App info, open App battery usage and turn on Allow background usage."
        : "If messages arrive late, check Allow background usage under App battery usage in App info."}
        {status?.ignoring_optimizations === false && " If delays persist, you can try Unrestricted."} Names vary by phone.</Hint>
      <AndroidSettingsButton label="Open Android app info" open={android.connectionAppSettings}
        failure="Open Android Settings → Apps → AgentNet → App battery usage." />
    </div>
    <div className="mt-3 border-t border-hairline pt-3">
      {status && <div role="status" className="font-semibold">
        {status.app_notifications === false && <p>App notifications are off. AgentNet requires them to enable the connection.</p>}
        <p>{status.channel_registered === false ? "Android hasn’t created the Background connection category yet."
          : status.channel_enabled === false ? "Background connection notifications are off."
          : status.channel_enabled && status.app_notifications ? "Background connection notifications are on."
          : status.channel_enabled ? "The Background connection category is enabled."
          : "Background notification settings are unavailable."}</p>
      </div>}
      <Hint>The Background connection notification includes Stop. Hiding it doesn’t turn off sync. Chat activity controls message alerts separately.</Hint>
      {status?.badging && <Hint>Android allows the background connection to show a notification dot. You can change it in this category.</Hint>}
      <AndroidSettingsButton label="Background notification settings" open={android.connectionSettings}
        failure="Open Android Settings → Apps → AgentNet → Notifications and select the Background connection notification category." />
    </div>
  </Card></section>;
}
