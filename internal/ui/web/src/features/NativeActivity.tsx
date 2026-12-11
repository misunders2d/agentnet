import { nativeActivityDetail } from "./NativeActivity.model";

// One live line under "X is working", like a messenger's "Running shell…".
// The report time stays available on hover; no transport wording is shown.
export function NativeActivity({ detail, className = "mx-4 mt-3 text-[14px] text-text-2 [overflow-wrap:anywhere]" }: { detail: string; className?: string }) {
  const activity = nativeActivityDetail(detail);
  if (!activity) return null;
  const line = <i>{activity.label}…</i>;
  return <p role="status" data-native-activity className={className}>
    {activity.at ? <time dateTime={activity.at} title={new Date(activity.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}>{line}</time> : line}
  </p>;
}

// What a run on this computer is doing exactly (local_detail): this device's
// own diagnostic, present only here, so a stuck run says what it is stuck on.
export function LocalStep({ detail, className = "mx-4 mt-1 text-[14px] text-muted [overflow-wrap:anywhere]" }: { detail?: string; className?: string }) {
  return detail ? <p data-local-step className={className}>Last step: {detail}</p> : null;
}
