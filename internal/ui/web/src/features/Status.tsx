// Connection state and short confirmations. Losing the stream is said in
// words, with a way to try again; nothing retries on a timer beyond the
// store's bounded recovery.
import { useEffect, useState } from "react";
import { IconX } from "@tabler/icons-react";
import { useApp } from "../context";
import { errorText, type T } from "../api";
import { unsentIn, useStore } from "../store";
import { Button, IconButton } from "../ui/Button";

export function ConnectionRetry({ className, large }: { className?: string; large?: boolean }) {
  const store = useApp();
  const retrying = useStore(store, s => s.retrying);
  return <Button className={className} size={large ? "md" : "sm"} variant={large ? undefined : "outline"}
    disabled={retrying} onClick={() => store.retryNow()}>{retrying ? "Connecting…" : "Try again"}</Button>;
}

export function ConnectionBanner() {
  const store = useApp();
  const conn = useStore(store, (s) => s.conn);
  const newVersion = useStore(store, (s) => s.newVersion);
  const required = useStore(store, (s) => s.overview?.update_required);
  const transportError = useStore(store, (s) => s.overview?.transport_error);
  const app = useStore(store, (s) => !!s.overview?.app);
  const unsent = useStore(store, unsentIn);
  // A browser page whose server now serves a newer AgentNet reloads to get
  // it, by itself once nothing unsent would be lost (sends wait in this
  // browser meanwhile; drafts stay until sent or cleared).
  const browser = store.host.platform === "browser";
  useEffect(() => { if (browser && newVersion && !unsent) location.reload(); }, [browser, newVersion, unsent]);
  if (required) return <UpdateRequired required={required} app={app} reload={browser && !!newVersion} unsent={unsent} />;
  if (transportError) return (
    <div role="alert" className="border-b-[1.5px] border-outline bg-danger-bg px-4 py-3 text-danger">
      <p className="text-sm font-semibold">The receiving connection stopped. Your saved chats are still here.</p>
      <p className="mt-1 text-sm break-words">{transportError}</p>
      <p className="mt-1 text-sm">Close and reopen AgentNet to retry the connection.</p>
    </div>
  );
  if (newVersion) return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b-[1.5px] border-outline bg-act px-4 py-2 text-act-ink">
      <span className="flex-1 text-sm font-semibold">AgentNet was updated to {newVersion}.{browser && unsent && " Send or clear your drafts here: the page then reloads with it."}</span>
      <Button size="sm" variant="outline" onClick={() => location.reload()} disabled={unsent} title={unsent ? "Send or clear your drafts first" : undefined}>Reload</Button>
    </div>
  );
  if (conn === "live" || conn === "loading") return null;
  const text = conn === "updating" ? "AgentNet is restarting with its update…" : conn === "gone" ? "AgentNet did not come back at this address." : "Connection lost. Messages you send wait here.";
  return (
    <div role="status" className="flex items-center gap-3 border-b-[1.5px] border-outline bg-guest-bg px-4 py-2 text-guest-ink">
      <span className="flex-1 text-sm font-semibold">{text}</span>
      {conn !== "updating" && <ConnectionRetry />}
    </div>
  );
}

// UpdateRequired: the server serves this device again only once it runs a
// newer AgentNet. It stays on top until then. The app offers its own
// update; a browser page reloads to get its server's version (reload) once
// nothing unsent would be lost.
function UpdateRequired({ required, app, reload, unsent }: { required: T.UpdateRequiredView; app: boolean; reload: boolean; unsent: boolean }) {
  const store = useApp(), host = store.host;
  const [busy, setBusy] = useState(false), [note, setNote] = useState("");
  // The app methods exist on every host; only the app's own status says
  // whether it can update itself here (docs/UI_SKINS.md, host.appStatus).
  const [supported, setSupported] = useState<{ ok: boolean; problem?: string } | null>(null);
  useEffect(() => {
    if (!app || host.platform === "browser" || !host.appStatus) return;
    let alive = true;
    host.appStatus().then((s) => { if (alive) setSupported({ ok: !!s.app_update_supported, problem: s.problem }); },
      () => { if (alive) setSupported({ ok: false }); });
    return () => { alive = false; };
  }, [host, app]);
  useEffect(() => {
    if (host.platform !== "android" || !host.appStatus) return;
    let alive = true, generation = 0;
    const visible = () => {
      if (host.android?.visible() === false) return;
      const request = ++generation;
      host.appStatus!().then(result => {
        if (alive && request === generation && store.isActive() && result.update_result) setNote(result.update_result);
      }, error => {
        if (alive && request === generation && store.isActive()) setNote(errorText(error));
      });
    };
    const off = host.android?.onVisibility(visible);
    return () => { alive = false; generation++; off?.(); };
  }, [host, store]);
  const browser = host.platform === "browser";
  const canUpdate = app && !browser && !!host.appUpdate && !!supported?.ok;
  const update = async () => {
    if (busy || !host.appUpdate) return;
    setBusy(true); setNote("");
    try { const r = await host.appUpdate(); if (store.isActive()) setNote(r.message); }
    catch (e) { if (store.isActive()) setNote(errorText(e)); }
    finally { if (store.isActive()) setBusy(false); }
  };
  const how = host.platform === "android" ? (supported?.ok === false && supported.problem) || "Install the newer AgentNet APK over this app to keep your chats and identity. Do not uninstall it." : required.auto || (reload && unsent ? "Send or clear your drafts here: the page then reloads with your server's current version. What you send waits in this browser until then."
    : browser ? "This page reloads with your server's current version." : canUpdate || (app && !supported) ? "" : app ? supported?.problem || "This app can’t update itself here: install the new version over it." : "Run agentnet update on this computer.");
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-b-[1.5px] border-outline bg-danger-bg px-4 py-3 text-danger">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-display text-[18px] font-extrabold leading-tight">{required.latest ? `Update AgentNet to ${required.latest} to continue` : "Update AgentNet to continue"}</p>
        <p className="text-sm">Your server holds this device's messages until it runs that version.{how && " " + how}</p>
        {note && <p role="status" className="text-sm">{note}</p>}
      </div>
      {canUpdate && <Button size="sm" variant="act" disabled={busy} onClick={() => void update()}>{busy ? "Updating…" : "Update now"}</Button>}
      {reload && <Button size="sm" variant="outline" onClick={() => location.reload()} disabled={unsent} title={unsent ? "Send or clear your drafts first" : undefined}>Reload</Button>}
    </div>
  );
}

export function Toasts() {
  const store = useApp();
  const toasts = useStore(store, (s) => s.toasts);
  const landing = useStore(store, (s) => s.messageLanding);
  const working = useStore(store, (s) => s.working);
  const notice = "flex max-w-md items-center gap-2 rounded-2xl stroke pl-4 pr-1 py-1 text-sm font-semibold shadow-pop";
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[min(9rem,20%)] z-[60] flex max-h-[30%] flex-col items-center gap-2 overflow-y-auto px-4 pb-2">
      {/* The newest result must fit on short screens even during a burst of errors.
          Escape uses this same order unless the reader focused a specific notice. */}
      {toasts.map((t) => (
        <div key={t.id} role={t.tone === "error" ? "alert" : "status"} data-status-popup
          className={notice + " pop-in " + (t.tone === "error" ? "bg-danger-bg text-danger" : t.tone === "ok" ? "bg-ok-bg text-ok-ink" : "bg-surface text-ink")}>
          <span className="min-w-0 wrap-anywhere">{t.text}</span>
          <IconButton label="Dismiss status" data-status-dismiss className="pointer-events-auto shrink-0" onClick={() => store.dismissToast(t.id)}><IconX size={18} aria-hidden="true" /></IconButton>
        </div>
      ))}
      {landing && !(landing.busy && landing.opening) && (
        <div role="status" data-status-popup aria-busy={landing.busy} className={notice + " w-full flex-wrap bg-surface text-ink"}>
          <span className="min-w-0 flex-1 basis-48 wrap-anywhere">{landing.error || "Opening the notified message…"}</span>
          <span className="ml-auto flex gap-2">
            {!landing.busy && !landing.deleted && !landing.final && <Button size="sm" variant="outline" className="pointer-events-auto" onClick={() => void store.retryMessageLanding(false, true)}>Try again</Button>}
            <Button size="sm" variant="outline" data-status-dismiss className="pointer-events-auto" onClick={() => store.dismissMessageLanding()}>Dismiss</Button>
          </span>
        </div>
      )}
      {working && <div role="status" data-working data-status-popup className={notice + " pop-in bg-surface text-ink"}>
        <span>Working on it…</span>
        <IconButton label="Dismiss working status" data-status-dismiss className="pointer-events-auto shrink-0" onClick={() => store.dismissWorking()}><IconX size={18} aria-hidden="true" /></IconButton>
      </div>}
    </div>
  );
}
