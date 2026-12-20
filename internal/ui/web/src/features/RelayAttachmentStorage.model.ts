// The relay owns this account and all ciphertext transfers. This is separate
// from the explicitly plaintext, per-conversation Project Space feature.
export type RelayStorageState = "local" | "not_configured" | "connected" | "migrating" | "needs_reconnect" | "offline";
export type RelayStorageAction = "connect" | "move" | "disconnect";
export interface RelayStorageAmount { files: number; bytes: number }
export interface RelayStorageStatus {
  can_admin: boolean;
  configured: boolean;
  connected: boolean;
  state: RelayStorageState;
  notice?: string;
  account?: { email: string; name: string };
  folder?: { id: string; name: string };
  local: RelayStorageAmount;
  remote: RelayStorageAmount;
  pending: RelayStorageAmount;
  remote_only_files: number;
  migration: { running: boolean; files: number; bytes: number; total_files: number; total_bytes: number; finished_at?: number };
  consent_url?: string;
  /** Google refused an upload because the Drive is full (state stays offline). */
  storage_full?: boolean;
  /** Admin only: whether a Google consent an admin started is still open.
   *  Absent from older relays. */
  consent_pending?: boolean;
  /** Admin only: Google's quota for the connected account; limit 0 = none stated. */
  drive_space?: { used: number; limit: number };
}

const states: RelayStorageState[] = ["local", "not_configured", "connected", "migrating", "needs_reconnect", "offline"];
const invalid = () => new Error("The relay’s attachment storage status was not understood. Refresh to try again.");
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
function amount(value: unknown): RelayStorageAmount {
  const v = record(value);
  return { files: count(v.files), bytes: count(v.bytes) };
}

/** Only a server-returned canonical Google consent URL becomes a link. The
 *  user follows it with a fresh gesture in the existing native browser path. */
export function googleConsentURL(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192) return "";
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.hostname !== "accounts.google.com" || u.port || u.username || u.password || u.hash || u.pathname !== "/o/oauth2/v2/auth") return "";
    if ([...u.searchParams.keys()].some(k => /^(?:client_secret|access_token|refresh_token|id_token)$/i.test(k))) return "";
    return value;
  } catch { return ""; }
}

export function readRelayStorage(value: unknown, consent = false): RelayStorageStatus {
  const v = record(value), migration = record(v.migration);
  if (typeof v.can_admin !== "boolean" || typeof v.configured !== "boolean" || typeof v.connected !== "boolean"
    || !states.includes(v.state as RelayStorageState) || typeof migration.running !== "boolean") throw invalid();
  const status: RelayStorageStatus = {
    can_admin: v.can_admin, configured: v.configured, connected: v.connected, state: v.state as RelayStorageState,
    local: amount(v.local), remote: amount(v.remote), pending: amount(v.pending), remote_only_files: count(v.remote_only_files),
    migration: { running: migration.running, files: count(migration.files), bytes: count(migration.bytes), total_files: count(migration.total_files), total_bytes: count(migration.total_bytes) },
  };
  if (v.storage_full === true) status.storage_full = true;
  // Drop private operator details even if an older relay includes them for a
  // non-admin. Never retain arbitrary response properties or credentials.
  if (status.can_admin) {
    if (typeof v.notice === "string") status.notice = v.notice;
    if (v.account) {
      const account = record(v.account);
      status.account = { email: typeof account.email === "string" ? account.email : "", name: typeof account.name === "string" ? account.name : "" };
    }
    if (v.folder) {
      const folder = record(v.folder);
      status.folder = { id: typeof folder.id === "string" ? folder.id : "", name: typeof folder.name === "string" ? folder.name : "" };
    }
    if (migration.finished_at !== undefined) status.migration.finished_at = count(migration.finished_at);
    if (typeof v.consent_pending === "boolean") status.consent_pending = v.consent_pending;
    if (v.drive_space) {
      const space = record(v.drive_space);
      status.drive_space = { used: count(space.used), limit: space.limit === undefined ? 0 : count(space.limit) };
    }
    if (consent && v.consent_url) {
      status.consent_url = googleConsentURL(v.consent_url);
      if (!status.consent_url) throw new Error("The relay did not return a valid Google consent link. Ask its operator to check Google setup.");
    }
  } else {
    status.local = { files: 0, bytes: 0 };
    status.remote = { files: 0, bytes: 0 };
    status.pending = { files: 0, bytes: 0 };
    status.remote_only_files = 0;
    status.migration = { running: false, files: 0, bytes: 0, total_files: 0, total_bytes: 0 };
  }
  return status;
}

export function canUseStorageAction(status: RelayStorageStatus, action: RelayStorageAction): boolean {
  if (!status.can_admin) return false;
  // Reconnect stays available while healthy too (MEL-893): the relay refuses
  // a different account while Drive attachments exist.
  if (action === "connect") return status.configured;
  if (status.migration.running || status.state === "migrating") return false;
  if (action === "move") return status.configured && status.connected && (status.state === "connected" || status.state === "offline") && status.local.files > 0;
  return status.connected && status.remote_only_files === 0 && status.remote.files === 0;
}

export const storageFiles = (n: number) => n.toLocaleString() + (n === 1 ? " file" : " files");
export function storageBytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"]; // everyday words (design review 2026-12-20); still 1024-based, as file managers show
  let index = 0;
  while (n >= 1024 && index < units.length - 1) { n /= 1024; index++; }
  return n.toLocaleString(undefined, { maximumFractionDigits: index ? 1 : 0 }) + " " + units[index];
}

/** broken: the relay's Drive needs someone to act (members ask an admin). */
export function storageBroken(status: RelayStorageStatus): boolean {
  return status.connected && (status.state === "needs_reconnect" || status.state === "offline");
}

/** An admin's one plain headline for the current state. */
export function storageTitle(status: RelayStorageStatus, connecting: boolean): string {
  if (connecting) return "Complete the Google connection";
  switch (status.state) {
    case "not_configured": return "Google Drive needs operator setup";
    case "connected": return "Google Drive connected";
    case "migrating": return "Moving attachments to Google Drive";
    case "needs_reconnect": return "Google Drive login expired";
    case "offline": return status.storage_full ? "Google Drive is full" : "Google Drive is unavailable";
    default: return "Attachments stored on this relay";
  }
}

/** The admin's one plain line under the headline. */
export function storageLine(status: RelayStorageStatus): string {
  switch (status.state) {
    case "not_configured": return "The relay operator needs to set up Google access before an admin can connect Drive.";
    case "needs_reconnect": return "Google no longer accepts this relay’s login. Reconnect the same Google account: until then, files kept only in Drive can’t be opened, and new attachments stay on the relay.";
    case "offline": return status.storage_full
      ? "New attachments stay on the relay. Free space in this Google Drive, then retry moving."
      : "Transfers retry by themselves. Each local copy stays until its Drive copy is verified.";
    case "migrating": return "Each local copy is removed only after its Drive copy is verified. Interrupted moves resume.";
    case "connected": return "New attachments go to this relay’s Google Drive, still end-to-end encrypted.";
    default: return "Attachments stay end-to-end encrypted. Connecting Google Drive never shares readable files with Google.";
  }
}

/** A member's one line; a broken Drive says whom to ask. */
export function storageMemberLine(status: RelayStorageStatus): string {
  if (status.state === "needs_reconnect" && status.connected) return "This workspace’s Google Drive needs reconnecting, so files kept there may not open. Ask a workspace admin.";
  if (status.state === "offline" && status.connected) return status.storage_full
    ? "This workspace’s Google Drive is full. Attachments still send. Ask a workspace admin to free space."
    : "This workspace’s Google Drive is unavailable, so some files may not open. Ask a workspace admin if it lasts.";
  if (status.connected) return "Attachments are kept in this workspace’s Google Drive, end-to-end encrypted.";
  return "Attachments are kept on this workspace’s server, end-to-end encrypted.";
}

/** Progress counts never show more done than total ("2 files of 1"), even
 *  from a relay that counted arrivals after the pass began. */
export function migrationCounts(m: RelayStorageStatus["migration"]) {
  const totalFiles = Math.max(m.total_files, m.files), totalBytes = Math.max(m.total_bytes, m.bytes);
  const max = totalBytes || totalFiles || 1;
  return { totalFiles, totalBytes, max, value: Math.min(totalBytes ? m.bytes : m.files, max) };
}

/** Why Disconnect is unavailable, in one line, or "" when it is safe. */
export function disconnectReason(status: RelayStorageStatus): string {
  if (!status.connected) return "";
  if (status.migration.running || status.state === "migrating") return "Disconnect is unavailable while attachments are being moved.";
  if (status.remote_only_files > 0) return `Disconnect is unavailable: ${storageFiles(status.remote_only_files)} ${status.remote_only_files === 1 ? "has its" : "have their"} only relay copy in Drive. Keep the account connected so ${status.remote_only_files === 1 ? "it stays" : "they stay"} accessible.`;
  if (status.remote.files > 0) return `Disconnect is unavailable: ${storageFiles(status.remote.files)} retained in Drive still need this account for access or cleanup, even when local copies exist.`;
  return "";
}

// The core bounds relay calls at 20 s. Free a silent card or dialog at 30 s.
// host.api has no AbortSignal, so a late write may still apply.
export class StorageTimeout extends Error {}
export function boundedStorage<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new StorageTimeout()), 30_000); });
  return Promise.race([work, bound]).finally(() => clearTimeout(timer));
}
