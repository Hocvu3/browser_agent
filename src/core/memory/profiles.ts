// SiteProfile repository (Repository pattern) on chrome.storage.local.

import type { SiteProfile } from "../../shared/types";

const KEY = "fa_profiles";

export class ProfileRepository {
  private cache: Record<string, SiteProfile> | null = null;

  private async all(): Promise<Record<string, SiteProfile>> {
    if (!this.cache) {
      const got = await chrome.storage.local.get(KEY);
      this.cache = (got[KEY] as Record<string, SiteProfile>) || {};
    }
    return this.cache;
  }

  async get(host: string): Promise<SiteProfile | null> {
    return (await this.all())[host] || null;
  }

  async list(): Promise<SiteProfile[]> {
    return Object.values(await this.all()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async update(host: string, patch: Partial<SiteProfile>): Promise<SiteProfile> {
    const all = await this.all();
    const cur = all[host] || { host, successes: 0, failures: 0, updatedAt: 0 };
    const next: SiteProfile = { ...cur, ...patch, host, updatedAt: Date.now() };
    all[host] = next;
    await chrome.storage.local.set({ [KEY]: all });
    return next;
  }

  async recordSuccess(host: string): Promise<void> {
    const p = await this.get(host);
    await this.update(host, { successes: (p?.successes || 0) + 1 });
  }

  /** A learnt layout that keeps failing is dropped (self-healing re-learns it). */
  async recordFailure(host: string): Promise<void> {
    const p = await this.get(host);
    const failures = (p?.failures || 0) + 1;
    if (p?.question && failures >= 3 && failures > (p.successes || 0)) {
      await this.update(host, { question: undefined, option: undefined, text: undefined, failures: 0 });
    } else await this.update(host, { failures });
  }

  async remove(host: string): Promise<void> {
    const all = await this.all();
    delete all[host];
    await chrome.storage.local.set({ [KEY]: all });
  }

  async clear(): Promise<void> {
    this.cache = {};
    await chrome.storage.local.set({ [KEY]: {} });
  }
}
