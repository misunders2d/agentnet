// You and your devices: your name, setting up your person, devices that
// ask to join as you, adding one with a one-use link, removing one. Keys
// and addresses stay behind Details; a device becomes you only when you
// approve it here.
import { IconCheck, IconCopy, IconDeviceLaptop, IconDeviceMobile, IconLink, IconPlus, IconServer, IconTrash } from "@tabler/icons-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { T } from "../api";
import { useApp } from "../context";
import { deviceKind, niceDevice, timeOf } from "../model";
import { useStore } from "../store";
import { PersonAvatar } from "../ui/Avatar";
import { Button, pictureLook } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Tag } from "../ui/Tag";
import { Card, copyText, Details, Fact, GroupLabel, Hint, input, PageHead, Skeleton, Tile } from "./Settings.parts";
import { usePortal } from "../owned";
import { openPictureEditor } from "../pictures.mjs";
import { QrCode } from "./Settings.qr";
import { Confirm } from "./Message.actions";
import { DeviceDecisions } from "./DeviceDecisions";
import { DeleteAccount } from "./DeleteAccount";

/** The words for this device's own request to join a person (Overview.link). */
const ownLinkText: Record<string, string> = {
  pending: "Waiting for your other device to approve this one. Open AgentNet there and answer it.",
  refused: "Your other device refused this one, so it did not join as you.",
  expired: "This device was not approved in time. Sign in with Google again, or make a new device link on your other device.",
  stale: "Your devices changed meanwhile. Sign in with Google again, or make a new device link on your other device.",
  failed: "Joining as you did not work.",
};

export const pendingLinks = (o: T.Overview | null) => (o?.links || []).filter((l) => l.state === "pending");

export const devicesOf = (p: T.PersonView): T.DeviceView[] =>
  p.devices && p.devices.length ? p.devices : [{ address: p.address, name: p.address.split("/").pop() || p.address, fingerprint: p.fingerprint || "", this: true }];

/** DeviceGlyph: the device's kind as its name says it (model.deviceKind); a laptop when it says nothing. */
export function DeviceGlyph({ name, size = 20 }: { name: string; size?: number }) {
  const kind = deviceKind(name);
  const Icon = kind === "phone" ? IconDeviceMobile : kind === "server" ? IconServer : IconDeviceLaptop;
  return <Icon size={size} stroke={1.8} />;
}

// ---- Profile ---------------------------------------------------------------

export function ProfileSection({ titleRef }: { titleRef?: React.Ref<HTMLHeadingElement> }) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const creation = useStore(store, s => s.personCreation);
  if (!o) return <><PageHead title="Profile" titleRef={titleRef} /><Skeleton /></>;
  const p = o.person;
  if (p) return <><PageHead title="Profile" titleRef={titleRef} lead="How you appear to people in your chats." /><Rename key={p.person} person={p} /><DeleteAccount key={"delete-" + p.person} person={p} /></>;

  const own = o.role !== "service" && o.link && ownLinkText[o.link.state];
  const approver = o.link?.state === "pending" && o.link.approver;
  return (
    <>
      <PageHead title="Set up your person" titleRef={titleRef} lead="A person is you, the human others chat with. A service or bot, like a server, doesn’t need one." />
      {own ? (
        <Card className="p-4">
          <p className="font-semibold">{approver ? `Waiting for approval on ${niceDevice(approver)}.` : own}</p>
          {approver && <Hint className="mt-2">On that device, open AgentNet → Settings → Your devices and approve this device. Keep AgentNet open and up to date there.</Hint>}
          {o.link?.state === "pending" && o.link.expires && <Hint className="mt-2">Approval window ends at {timeOf(o.link.expires)}.</Hint>}
          {o.link?.state === "pending" && <Hint className="mt-2">Lost your other devices? Ask your workspace admin to reset your access.</Hint>}
          {o.link?.detail && <Hint className="mt-1">{o.link.detail}</Hint>}
        </Card>
      ) : !o.persons ? (
        <Card className="p-4"><p>Chats between people aren’t available on this AgentNet.</p></Card>
      ) : o.role === "service" ? (
        <Card className="p-4"><p>This computer is a service or bot, so it has no person. Its own agent conversations are under Agents.</p></Card>
      ) : o.role === "unset" ? (
        <CreatePerson key={o.me.address + "|" + o.me.fingerprint} />
      ) : (
        <Card className="p-4"><p>This computer has no person yet.</p></Card>
      )}
      {!creation && o.persons && o.role === "unset" && o.link?.state !== "pending" && store.host.platform === "daemon" && <ServiceRole />}
    </>
  );
}

function ServiceRole() {
  const store = useApp();
  const [open, setOpen] = useState(false);
  const saving = useStore(store, s => s.serviceSaving);
  return <div className="mt-4">
    <Button variant="outline" disabled={saving} aria-busy={saving || undefined} onClick={() => setOpen(true)}>{saving ? "Saving as a service or bot…" : "It is a service or bot…"}</Button>
    <Confirm open={open} onOpenChange={setOpen} title="A service or bot" ok="It is a service or bot" danger={false}
      onOk={() => void store.makeService()}>
      <p>This computer has no person. Nobody writes personal chats as a human here, or asks others to trust it as one. It keeps its device conversations and invitations.</p>
      <p className="mt-2">Choose this for a server, automation or bot.</p>
    </Confirm>
  </div>;
}

function Rename({ person }: { person: T.PersonView }) {
  const store = useApp();
  const portal = usePortal();
  const picture = useStore(store, s => s.pictureChange);
  const pending = useStore(store, s => s.personRename);
  const offline = useStore(store, s => s.conn !== "live");
  const [name, setName] = useState(person.label);
  const previousName = useRef(person.label);
  const progress = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = previousName.current; previousName.current = person.label;
    setName(value => value === before ? person.label : value); // keep a newer edit
  }, [person.label]);
  useLayoutEffect(() => { if (pending) progress.current?.scrollIntoView({ block: "nearest", behavior: "instant" }); }, [pending?.request, pending?.error]);
  const devices = devicesOf(person);
  const changed = name.trim() !== person.label && !!name.trim();
  const submit = (label: string) => { void store.api.renamePerson(label).catch(() => {}); };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!changed || pending || offline) return;
    submit(name.trim());
  };
  return (
    <Card className="overflow-hidden">
      <div className="dots flex flex-col items-center gap-3 border-b-[1.5px] border-outline bg-sunken px-4 pb-5 pt-6 text-center lg:border-b">
        <PersonAvatar name={name.trim() || person.label} seed={person.person || person.address} size={72} />
        <div className="min-w-0 max-w-full">
          <p className="truncate font-display text-[28px] font-extrabold leading-tight">{name.trim() || person.label}</p>
		  {person.email && <p className="mt-1 break-all text-sm text-muted">{person.email} · verified by this workspace</p>}
          <p className="mt-1 flex flex-wrap justify-center gap-1.5">
            {devices.map((d) => (
              <span key={d.address} className="inline-flex items-center gap-1 rounded-full stroke bg-surface px-2.5 py-0.5 text-[14px] font-semibold">
                <DeviceGlyph name={d.name} size={14} />{niceDevice(d.name)}{d.this && <span className="font-normal text-muted">· this one</span>}
              </span>
            ))}
          </p>
          {person.published === false && <Hint className="mt-2">Not on your server yet: AgentNet adds you when it connects.</Hint>}
        </div>
      </div>
      {person.state === "self" && <div className="flex flex-wrap gap-2 p-4">
        <Button disabled={!!picture} onClick={async () => { if (await openPictureEditor({ into: portal, look: pictureLook, current: person.picture_url, save: png => store.api.setPersonPicture(png) })) await store.refetch(); }}>Choose picture</Button>
        {person.picture && <Button disabled={!!picture} onClick={() => { void store.run(a => a.setPersonPicture(""), "Picture removed."); }}>Remove picture</Button>}
        {picture && <p role="status" className="w-full text-sm text-muted">{picture.saved ? "Picture change saved; checking current state…" : picture.png ? "Saving picture…" : "Removing picture…"}</p>}
        {picture?.saved && <Button variant="ghost" onClick={() => { void store.refetch(); }}>Check picture status</Button>}
      </div>}
      {person.state === "self" && pending ? (
        <section ref={progress} aria-label="Name change" className="space-y-3 border-t border-hairline p-4">
          <p className="font-semibold">{pending.error ? "Name change needs review" : pending.saved ? "Name saved; checking current profile" : "Saving your name"}</p>
          <p className="break-words"><b>{pending.request.label}</b></p>
          <p role={pending.error ? "alert" : "status"}>{pending.error ? "Could not confirm this name. " + pending.error : "You can leave this page while the change finishes."}</p>
          {pending.error && <p className="text-sm text-muted">Current name: {person.label}. A response can be lost after saving. Check current status before retrying the exact name.</p>}
          <div className="flex flex-wrap gap-2">
            {(pending.saved || pending.error) && <Button variant="outline" onClick={() => void store.refetch()}>Check name status</Button>}
            {pending.error && <><Button variant="act" disabled={offline} onClick={() => submit(pending.request.label)}>Retry name change</Button><Button variant="ghost" onClick={() => { setName(pending.request.label); store.clearPersonRename(pending.request); }}>Edit name again</Button></>}
          </div>
        </section>
      ) : person.state === "self" && (
        <form onSubmit={save} className="space-y-2.5 p-4">
          <label htmlFor="settings-name" className="block font-semibold">Your name</label>
          <div className="flex gap-2">
            <input id="settings-name" className={input} value={name} maxLength={64} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            {changed && <Button type="submit" variant="act" className="fade-in shrink-0" disabled={offline}>Save</Button>}
          </div>
          <Hint>This is what people see in chats. Your chats, devices and permissions stay the same. Names aren’t checked, so someone else can pick the same one.</Hint>
        </form>
      )}
    </Card>
  );
}

function CreatePerson() {
  const store = useApp();
  const pending = useStore(store, s => s.personCreation);
  const serviceSaving = useStore(store, s => s.serviceSaving);
  const offline = useStore(store, s => s.conn !== "live");
  const [name, setName] = useState("");
  const [checking, setChecking] = useState(false);
  const progress = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (pending) progress.current?.scrollIntoView({ block: "nearest", behavior: "instant" }); }, [pending?.request, pending?.error]);
  const submit = (label: string) => { void store.api.createPerson(label).catch(() => {}); };
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || pending || offline || serviceSaving) return;
    submit(name.trim());
  };
  return (
    <div className="space-y-4">
      <Card className="p-4">
        {pending ? <section ref={progress} aria-label="Person setup" className="space-y-3">
          <p className="font-semibold">{pending.error ? "Person setup needs review" : pending.saved ? "Setup saved; checking current profile" : "Setting up your person"}</p>
          <p className="break-words"><b>{pending.request.label}</b></p>
          <p role={pending.error ? "alert" : "status"}>{pending.error ? "Could not confirm setup. " + pending.error : pending.saved?.note || "You can leave this page while setup finishes. Your person is available after setup is confirmed."}</p>
          {pending.error && <Hint>A response can be lost after saving. Check current status before retrying this name; AgentNet checks whether this device is already set up.</Hint>}
          <div className="flex flex-wrap gap-2">
            {(pending.saved || pending.error) && <Button variant="outline" disabled={checking} onClick={() => { setChecking(true); void store.refetch().finally(() => setChecking(false)); }}>{checking ? "Checking setup…" : "Check setup status"}</Button>}
            {pending.error && <><Button variant="act" disabled={offline || checking} onClick={() => submit(pending.request.label)}>Retry person setup</Button><Button variant="ghost" onClick={() => { setName(pending.request.label); store.clearPersonCreation(pending.request); }}>Edit setup name</Button></>}
          </div>
        </section> : <form onSubmit={create} className="space-y-3">
          <label htmlFor="settings-new-name" className="block font-semibold">Your name</label>
          <input id="settings-new-name" className={input} value={name} maxLength={64} autoComplete="name" placeholder="What people call you" onChange={(e) => setName(e.target.value)} />
          <Hint>It’s the name people see. It isn’t checked, so it proves nothing on its own.</Hint>
          <Button type="submit" variant="act" size="lg" disabled={!name.trim() || offline || serviceSaving}>Set up my person</Button>
        </form>}
      </Card>
      <Hint className="px-1">Already use AgentNet on another device? Add this one from there instead (Settings → Your devices → Add a device), so you’re one person everywhere.</Hint>
    </div>
  );
}

// ---- Devices -----------------------------------------------------------------

export function DevicesSection({ titleRef }: { titleRef?: React.Ref<HTMLHeadingElement> }) {
  const store = useApp();
  const o = useStore(store, (s) => s.overview);
  const removals = useStore(store, (s) => s.deviceRemovals);
  const [removing, setRemoving] = useState<T.DeviceView | null>(null);
  if (!o) return <><PageHead title="Your devices" titleRef={titleRef} /><Skeleton /></>;
  const p = o.person;
  if (!p) return (
    <>
      <PageHead title="Your devices" titleRef={titleRef} />
      <Card className="p-4"><p>Set up your person first (Settings → Profile). Then you can use AgentNet as yourself on your phone and other computers.</p></Card>
    </>
  );
  const devices = devicesOf(p);
  const requests = pendingLinks(o);
  return (
    <>
      <PageHead title="Your devices" titleRef={titleRef} lead="You’re one person on each of these. A new one joins with a link from here, and becomes you only when you approve it." />
      <DeviceDecisions />
      {requests.length > 0 && <div className="mb-5 space-y-3">{requests.map((l) => <DeviceRequest key={l.id} link={l} />)}</div>}
      <GroupLabel>{devices.length === 1 ? "1 device" : devices.length + " devices"}</GroupLabel>
      <ul className="space-y-3">
        {devices.map((d) => {
          const removal = removals?.[d.address];
          if (removal && removal.person === p.person && removal.device.fingerprint === d.fingerprint) return (
            <li key={d.address} role="status" aria-label={"Removing " + niceDevice(d.name)} className="rounded-xl border border-hairline bg-surface p-3 text-sm">
              <p>{removal.saved ? "Removal saved; checking current device state…" : "Removing " + niceDevice(d.name) + "…"}</p>
              <p className="mt-1 text-muted">Access changes after removal is confirmed.</p>
              {removal.saved && <Button variant="ghost" size="sm" onClick={() => void store.refetch()}>Check removal status</Button>}
            </li>
          );
          const copy = (o.history || []).find((h) => h.device === d.address);
          const canRemove = !d.this && devices.length > 1;
          return (
            <li key={d.address}>
              <Card className="px-4 pb-1 pt-4">
                <div className="flex items-center gap-3">
                  <Tile color={d.this ? "#B5E3C4" : "#A8D8FF"} size={44}><DeviceGlyph name={d.name} size={24} /></Tile>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{niceDevice(d.name)} {d.this && <Tag tone="ok">This one</Tag>}</p>
                    <p className="text-[14px] text-muted">{d.this ? "You’re using it now" : "One of your devices"}</p>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-start justify-between gap-x-3">
                  <Details className="min-w-0 flex-1">
                    <Fact name="Address">{d.address}</Fact>
                    <Fact name="Key">{d.fingerprint || "not available"}</Fact>
                    {copy && <Fact name="History"><span className="font-sans break-normal">{copyWords(copy)}</span></Fact>}
                    {copy && copy.state !== "done" && copy.state !== "ended" && copy.total > 0 && (
                      <div className="mt-3" role="progressbar" aria-label={"Copying your chats to " + niceDevice(d.name)} aria-valuemin={0} aria-valuemax={copy.total} aria-valuenow={copy.done}>
                        <div className="h-2.5 overflow-hidden rounded-full stroke bg-sunken"><div className="h-full bg-agent-fill transition-[width] duration-300" style={{ width: Math.round((copy.done / copy.total) * 100) + "%" }} /></div>
                      </div>
                    )}
                  </Details>
                  {canRemove && (
                    <button type="button" onClick={() => setRemoving(d)} aria-label={"Remove " + niceDevice(d.name)}
                      className="-mr-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold text-danger hover:bg-danger-bg">
                      <IconTrash size={16} aria-hidden="true" />Remove
                    </button>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
      {o.role === "person" && <AddDevice />}
      <RemoveDevice device={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

function copyWords(h: T.HistoryCopy): string {
  if (h.state === "ended") return "Copying your chats stopped: it’s no longer your device";
  const parts: string[] = [];
  if (h.deferred) parts.push(h.deferred + " pending history items");
  else if (h.state !== "done") parts.push(h.total ? "Preparing history · " + h.done + " of " + h.total + " chats" : "Preparing history on this device");
  if (h.blocked) parts.push(h.blocked + " blocked history copies");
  if (h.queued) parts.push(h.queued + " waiting to send");
  if (h.custody) parts.push(h.custody + " on the server, waiting for the device");
  if (h.retained) parts.push(h.retained + " history items accepted for background import");
  if (h.on_server) parts.push(h.on_server + " older messages kept on the server until that device scrolls back");
  if (parts.length) return parts.join(" · ");
  if (!h.delivery_known) return "History prepared here · delivery confirmation unavailable";
  return h.delivered ? h.delivered + " history copies delivered · nothing waiting to send here" : "No message history waiting to send from this device";
}

/** DeviceRequest: a new device asking to join as you. It is an OK only you give. */
function DeviceRequest({ link }: { link: T.LinkRequest }) {
  const store = useApp();
  const [busy, setBusy] = useState(false);
  const decide = async (accept: boolean) => {
    setBusy(true);
    const r = await store.run((a) => a.decideDevice(link.id, accept));
    if (r) store.toast(r.note || (accept ? niceDevice(link.name) + " is now one of your devices." : "Refused."), "ok");
    setBusy(false);
  };
  return (
    <section aria-label={"New device " + link.name} className="overflow-hidden rounded-2xl stroke bg-surface shadow-pop">
      <div className="flex items-center justify-between gap-3 border-b-[1.5px] border-outline bg-act px-4 py-2 text-act-ink lg:border-b">
        <span className="rounded-md bg-surface px-2 py-0.5 text-[14px] font-semibold text-ink stroke">Needs your OK</span>
        <span className="text-[14px] font-semibold tnum">asked {timeOf(link.requested_at)}</span>
      </div>
      <div className="p-4">
        <div className="flex items-center gap-3">
          <Tile color="#A8D8FF" size={44}><DeviceGlyph name={link.name} size={24} /></Tile>
          <h3 className="font-display text-[20px] font-bold leading-tight">“{link.name}” asks to join as you</h3>
        </div>
        <p className="mt-3 text-[15px]">Approve it only if you just signed in with Google or opened your device link on it yourself. Once approved it is you: it sends and gets your chats, and your chats are copied to it.</p>
        <Details>
          <Fact name="Address">{link.address}</Fact>
          <Fact name="Key">{link.fingerprint}</Fact>
          <Fact name="Ends">{new Date(link.expires).toLocaleString()}</Fact>
        </Details>
        <div className="mt-3 flex flex-col gap-2 @md:flex-row">
          <Button variant="act" className="@md:flex-1" disabled={busy} icon={<IconCheck size={18} />} onClick={() => decide(true)}>Yes, it’s mine</Button>
          <Button variant="outline" className="@md:flex-1" disabled={busy} onClick={() => decide(false)}>No, refuse it</Button>
        </div>
      </div>
    </section>
  );
}

function AddDevice() {
  const store = useApp();
  const [link, setLink] = useState<T.DeviceLink | null>(null);
  const [open, setOpen] = useState(false), [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const make = async () => {
    setOpen(true);
    if (working.current || (link && Date.parse(link.expires) > Date.now())) return;
    working.current = true;
    setLink(null); setError("");
    setBusy(true);
    // A refusal in plain words (a 409, from the daemon or the browser
    // engine) shows in this sheet, not in a toast behind it; any other
    // failure reads generically (MEL-885).
    try {
      setLink(await store.api.deviceLink());
      void store.refetch();
    } catch (e) {
      const status = (e as { status?: number })?.status;
      setError(e instanceof Error && e.message && status === 409 ? e.message : "Could not make a link. Try again.");
    } finally { working.current = false; setBusy(false); }
  };
  const close = () => {
    setOpen(false);
    // Closing during creation does not cancel the native operation. Retain its
    // result for an intentional reopening; completion never opens a dialog.
    if (!busy) setLink(null);
  };
  return (
    <div className="mt-5">
      <Button variant="act" size="lg" icon={<IconPlus size={20} />} onClick={make}>Add a device</Button>
      <LinkSheet open={open} link={link} error={error} onRetry={make} onClose={close} />
    </div>
  );
}

function LinkSheet({ open, link, error, onRetry, onClose }: {
  open: boolean; link: T.DeviceLink | null; error: string; onRetry: () => void; onClose: () => void;
}) {
  const store = useApp();
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const copyRequest = useRef(0);
  const copying = useRef(false);
  useEffect(() => {
    copyRequest.current++;
    copying.current = false;
    setCopyState("idle");
    return () => { copyRequest.current++; };
  }, [open, link?.url]);
  const page = !!link && /^https:\/\//.test(link.url);
  const copy = async () => {
    if (!link || copying.current) return;
    copying.current = true;
    const request = ++copyRequest.current;
    setCopyState("copying");
    const ok = await copyText(link.url, store.host.android);
    if (request !== copyRequest.current) return;
    copying.current = false;
    setCopyState(ok ? "copied" : "failed");
  };
  return (
    <Sheet open={open} onOpenChange={(open) => { if (!open) onClose(); }} title="Add a device"
      description="It joins as you only after you approve it here."
      footer={<div className="flex gap-2">{link && <Button variant="act" className="flex-1" disabled={copyState === "copying"} icon={copyState === "copied" ? <IconCheck size={18} /> : <IconCopy size={18} />} onClick={copy}>{copyState === "copied" ? "Copied" : copyState === "copying" ? "Copying…" : page ? "Copy link" : "Copy code"}</Button>}{!link && error && <Button variant="act" onClick={onRetry}>Try again</Button>}<Button variant="outline" onClick={onClose}>Done</Button></div>}>
      {!link && <p role={error ? "alert" : "status"}>{error || "Making a one-use link…"}</p>}
      {link && (
        <div className="space-y-4">
          {copyState === "failed" && <p role="alert">Copy didn’t work here. Select the link and copy it by hand.</p>}
          <ol className="space-y-3">
            <Step n={1}>{page ? "On your new device, scan this code with its camera, or open the link below in its browser." : "On your new device, run AgentNet’s join with this code."}</Step>
            <Step n={2}>Come back here: it shows up under Your devices. Approve it.</Step>
          </ol>
          {page && <div className="flex justify-center"><QrCode text={link.url} label="QR code of the link for your new device" /></div>}
          <div className="flex items-start gap-3 rounded-2xl stroke bg-surface p-3">
            <IconLink size={20} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
            <code className="line-clamp-3 min-w-0 flex-1 select-all break-all font-mono text-[14px] leading-5" aria-label={page ? "Link" : "Code"}>{link.url}</code>
          </div>
          <Hint>Works once, until {timeOf(link.expires)}. Anyone with it can ask to be you, so give it only to your own device. You still approve it here.</Hint>
        </div>
      )}
    </Sheet>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full stroke bg-surface font-display text-[14px] font-bold tnum">{n}</span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
}

function RemoveDevice({ device, onClose }: { device: T.DeviceView | null; onClose: () => void }) {
  const store = useApp();
  const name = device ? niceDevice(device.name) : "";
  const remove = () => {
    if (!device) return;
    void store.run((a) => a.removeDevice(device.address));
    onClose();
  };
  return (
    <Sheet open={!!device} onOpenChange={(open) => { if (!open) onClose(); }} title={"Remove " + name + "?"}
      footer={<div className="flex flex-col gap-2 sm:flex-row-reverse"><Button variant="danger" className="sm:flex-1" onClick={remove}>{"Remove " + name}</Button><Button variant="outline" className="sm:flex-1" onClick={onClose}>Keep it</Button></div>}>
      <p>{name} stops being you: new chats no longer reach it. If you added it with a link, your server stops letting it in too.</p>
      <Hint className="mt-2">What it already has stays on it. Removing can’t erase that.</Hint>
    </Sheet>
  );
}
