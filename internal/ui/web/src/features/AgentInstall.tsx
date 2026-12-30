// The local execution host supplies both values. Never infer the host OS
// from a webview, or offer a download for a remote catalog record.
import { useState } from "react";
import { errorText, type T } from "../api";
import { Button } from "../ui/Button";

export function InstallLink({ label, install }: { label: string; install: T.HarnessInstall }) {
  return <a href={install.url} target="_blank" rel="noopener noreferrer"
    className="inline-flex min-h-11 items-center px-3 py-2 font-semibold underline underline-offset-2">
    Install {label} for {install.os}
  </a>;
}

export function InstallHint() {
  return <p className="text-[14px]">Rechecking uses the PATH AgentNet started with. If you installed the program in a new folder, make sure it’s on PATH, then fully quit and relaunch AgentNet with the updated PATH. For a separate daemon, restart it with that PATH.</p>;
}

export function InstallOptions({ harnesses, refresh, label }: {
  harnesses: T.HarnessView[]; refresh: () => Promise<void>; label: (name: string) => string;
}) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const missing = harnesses.filter(h => !h.found && h.install);
  if (!missing.length) return null;
  const check = async () => {
    if (checking) return;
    setChecking(true); setError("");
    try { await refresh(); }
    catch (e) { setError(errorText(e)); }
    finally { setChecking(false); }
  };
  return <div className="mt-3 space-y-2 rounded-2xl bg-sunken p-3">
    <InstallHint />
    <div className="flex flex-wrap gap-x-2">
      {missing.map(h => h.install && <InstallLink key={h.name} label={label(h.name)} install={h.install} />)}
    </div>
    <Button size="sm" disabled={checking} onClick={check}>{checking ? "Checking programs…" : "Check installed programs"}</Button>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
