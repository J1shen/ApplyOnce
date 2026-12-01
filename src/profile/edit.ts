import type { Profile } from './schema';

/** 不可变地设置档案里某个路径的值,返回新档案 */
export function setIn(profile: Profile, path: string, value: string): Profile {
  const next = structuredClone(profile) as unknown as Record<string, unknown>;
  const parts = path.match(/[^.[\]]+/g) ?? [];
  let cur: Record<string, unknown> = next;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur[parts[i]] as Record<string, unknown>;
    if (cur == null) return profile;
  }
  cur[parts[parts.length - 1]] = value;
  return next as unknown as Profile;
}
