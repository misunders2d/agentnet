// Setting up a named agent on this computer: its name (new agents only:
// a saved name is signed and does not change here), the program it runs
// and the folder it works in. Saving runs nothing.
import { useEffect, useRef, useState } from "react";
import type { T } from "../api";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { InstallOptions } from "./AgentInstall";
import { harnessName } from "./DefaultAgent";
import { FolderField } from "./AssistantSetup.folders";

export interface AgentSetup { label: string; harness: string; dir: string }

export function AgentSheet({ open, onOpenChange, harnesses, agent, onSave, refresh }: {
  refresh: () => Promise<void>; open: boolean; onOpenChange: (v: boolean) => void; harnesses: T.HarnessView[]; agent?: T.CatalogAgent; onSave: (s: AgentSetup) => Promise<boolean>;
}) {
  const [label, setLabel] = useState("");
  const [harness, setHarness] = useState("");
  const [dir, setDir] = useState("");
  const [busy, setBusy] = useState(false);
  const session = useRef(0);
  useEffect(() => {
    if (!open) return;
    setLabel(""); setBusy(false);
    setHarness(agent?.responder?.harness || harnesses.find((h) => h.found)?.name || "");
    setDir(agent?.responder?.dir || "");
    return () => { session.current++; };
  }, [open]);
  const absolute = dir.trim().startsWith("/") || /^[A-Za-z]:\\/.test(dir.trim());
  const ready = (!!agent || !!label.trim()) && harnesses.some(h => h.found && h.name === harness) && absolute;
  const save = async () => {
    if (busy || !ready) return;
    const opened = session.current;
    setBusy(true);
    try {
      const saved = await onSave({ label: label.trim(), harness, dir: dir.trim() });
      if (saved && opened === session.current) onOpenChange(false);
    } finally {
      if (opened === session.current) setBusy(false);
    }
  };
  const found = harnesses.filter((h) => h.found);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={agent ? "Turn on " + agent.record.label : "New agent"}
      description={agent ? "Choose what it runs and where it works." : "Give it a name, the program it runs and the folder it works in."}
      footer={
        <div className="flex flex-col gap-2">
          <Button variant="act" size="lg" disabled={!ready || busy} onClick={save}>{busy ? (agent ? "Turning on " + agent.record.label + "…" : "Creating " + label.trim() + "…") : agent ? "Turn on" : "Create agent"}</Button>
          <Button variant="ghost" size="lg" onClick={() => onOpenChange(false)}>Cancel</Button>
        </div>
      }>
      {!agent && <>
        <label htmlFor="agent-name" className="block text-[14px] font-bold">Name</label>
        <input id="agent-name" disabled={busy} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={64} autoComplete="off" placeholder="e.g. Stocky"
          className="mt-1.5 min-h-12 w-full rounded-2xl bg-surface stroke px-3.5 text-[16px] outline-none focus-visible:ring-2 focus-visible:ring-agent-ink" />
      </>}
      <fieldset disabled={busy} className={agent ? "" : "mt-5"}>
        <legend className="text-[14px] font-bold">Program</legend>
        {!found.length && <p className="pt-1 text-[14px] text-danger">No installed program is available for this setup.</p>}
        <div className="mt-1.5 flex flex-col gap-2">
          {found.map((h) => (
            <label key={h.name} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-surface px-3.5 stroke has-[:checked]:bg-agent">
              <input type="radio" name="agent-harness" value={h.name} checked={harness === h.name} onChange={() => setHarness(h.name)} className="size-5 accent-[var(--an-agent-ink)]" />
              <span className="flex-1 font-semibold capitalize">{harnessName(h.name)}</span>
              <span className="text-[14px] text-muted">Installed here</span>
            </label>
          ))}
        </div>
        <InstallOptions harnesses={harnesses} refresh={refresh} label={harnessName} />
      </fieldset>
      <div className="mt-5">
        <FolderField label="Works in" value={dir} onChange={setDir} disabled={busy}
          hint="Saving runs nothing. Whether the program is signed in shows the first time it works." />
      </div>
    </Sheet>
  );
}
