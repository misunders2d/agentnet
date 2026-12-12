// Remote agent catalog failure backoff (MEL-928): avoids hammering the relay on
// every overview reload when a remote peer host is offline or lacks catalog support.
export class CatalogBackoff {
  private entries = new Map<string, { fails: number; until: number; agents: Set<string> }>();

  shouldFetch(host: string, local: string, allAgents: string[], seen: Set<string>, now = Date.now()): boolean {
    if (host === local) return true;
    const needed = allAgents.filter(a => !seen.has(a));
    if (!needed.length) return false;
    const fail = this.entries.get(host);
    if (!fail) return true;
    if (needed.some(a => !fail.agents.has(a))) return true;
    return now >= fail.until;
  }

  noteSuccess(host: string) { this.entries.delete(host); }

  noteFailure(host: string, agents: string[], now = Date.now()) {
    const fails = (this.entries.get(host)?.fails || 0) + 1;
    const wait = Math.min(60000, 5000 * Math.pow(2, fails - 1));
    this.entries.set(host, { fails, until: now + wait, agents: new Set(agents) });
  }

  clear() { this.entries.clear(); }
}
