import { browser } from 'wxt/browser';
import { normalizeProfile, type Profile } from './profile/schema';
import { normalizeSettings, type Settings } from './settings';
import { normalizeSchools, type School } from './tracker/types';
import type { CacheEntry, HostCache } from './mapping/engine';
import { normalizeMaterials, type Materials } from './materials';

// 所有数据只存在本机浏览器的 chrome.storage.local 里。

const KEYS = {
  profile: 'profile',
  settings: 'settings',
  cache: 'mappingCache',
  schools: 'schools',
  materials: 'materials',
} as const;

async function get<T>(key: string): Promise<T | undefined> {
  const res = await browser.storage.local.get(key);
  return res[key] as T | undefined;
}

const set = (key: string, value: unknown) => browser.storage.local.set({ [key]: value });

export const loadProfile = async (): Promise<Profile> => normalizeProfile(await get(KEYS.profile));
export const saveProfile = (p: Profile) => set(KEYS.profile, p);

export const loadSettings = async (): Promise<Settings> => normalizeSettings(await get(KEYS.settings));
export const saveSettings = (s: Settings) => set(KEYS.settings, s);

export const loadSchools = async (): Promise<School[]> => normalizeSchools(await get(KEYS.schools));
export const saveSchools = (s: School[]) => set(KEYS.schools, s);

export const loadMaterials = async (): Promise<Materials> => normalizeMaterials(await get(KEYS.materials));
export const saveMaterials = (m: Materials) => set(KEYS.materials, m);

type AllCache = Record<string, HostCache>;

export async function loadHostCache(host: string): Promise<HostCache> {
  const all = (await get<AllCache>(KEYS.cache)) ?? {};
  return all[host] ?? {};
}

export async function mergeHostCache(host: string, entries: Record<string, CacheEntry>) {
  if (!Object.keys(entries).length) return;
  const all = (await get<AllCache>(KEYS.cache)) ?? {};
  all[host] = { ...(all[host] ?? {}), ...entries };
  await set(KEYS.cache, all);
}

export async function removeHostCacheEntry(host: string, key: string) {
  const all = (await get<AllCache>(KEYS.cache)) ?? {};
  if (all[host]) {
    delete all[host][key];
    await set(KEYS.cache, all);
  }
}

export async function cacheStats(): Promise<{ hosts: number; entries: number }> {
  const all = (await get<AllCache>(KEYS.cache)) ?? {};
  return { hosts: Object.keys(all).length, entries: Object.values(all).reduce((n, h) => n + Object.keys(h).length, 0) };
}

export const clearCache = () => browser.storage.local.remove(KEYS.cache);
