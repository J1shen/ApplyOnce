import type { Profile } from '../profile/schema';
import { norm } from './options';
import { tr } from '../i18n';

// 弹窗式添加(Slate 的 "Add Employer" / "Add Referee"):弹窗里一次只填一条,
// 要判断这次该填档案里的第几条。做法:页面上已经列出的条目跳过,
// 再按弹窗标题挑类型合适的(本科弹窗优先选本科那条)。

export type ListRoot = 'education' | 'experience' | 'recommenders';

const LIST_PATH = /^(education|experience|recommenders)\[(\d+|\*)\]/;

export function listRootOf(path: string): ListRoot | null {
  return (path.match(LIST_PATH)?.[1] as ListRoot | undefined) ?? null;
}

/** 把列表路径的下标换掉:education[0].major → education[2].major 或 education[*].major */
export function withIndex(path: string, index: number | '*'): string {
  return path.replace(LIST_PATH, (_, root) => `${root}[${index}]`);
}

/** 页面上用来识别"这条已经添加过"的文字 */
function markers(profile: Profile, root: ListRoot, i: number): string[] {
  if (root === 'education') return [profile.education[i].institution];
  if (root === 'experience') return [profile.experience[i].organization];
  const r = profile.recommenders[i];
  return [r.email, `${r.lastName} ${r.firstName}`, `${r.firstName} ${r.lastName}`];
}

const BACHELOR = /bachelor|undergrad|\bb\.?\s?(eng|sc|a|s|e)\b|\bbeng\b|\bbsc\b|学士|本科/i;
const POSTGRAD = /master|doctor|ph\.?d|\bm\.?\s?(eng|sc|a|s)\b|\bmeng\b|\bmsc\b|硕士|博士/i;

/** 这一条和弹窗标题对得上吗(本科弹窗配本科学历,工作弹窗配工作经历) */
function fits(profile: Profile, root: ListRoot, i: number, title: string): boolean {
  const t = title.toLowerCase();
  if (root === 'education') {
    const degree = profile.education[i].degree;
    if (/undergrad|\bug\b|bachelor/.test(t)) return BACHELOR.test(degree);
    if (/postgrad|\bpg\b|master|doctoral|graduate/.test(t)) return POSTGRAD.test(degree);
    return true;
  }
  if (root === 'experience') {
    const kind = profile.experience[i].kind;
    if (/employ|work|job|company/.test(t)) return kind === 'work' || kind === 'internship';
    if (/research/.test(t)) return kind === 'research';
    return true;
  }
  return true;
}

export interface DialogPick {
  index: number;
  reason: string;
}

export function pickDialogEntry(root: ListRoot, profile: Profile, dialogTitle: string, listedText: string): DialogPick {
  const items = profile[root];
  if (!items.length) return { index: 0, reason: '' };
  const listed = ` ${norm(listedText)} `;
  const isListed = (i: number) =>
    markers(profile, root, i)
      .map(norm)
      .filter((m) => m.length >= 3)
      .some((m) => listed.includes(` ${m} `));

  const order = items.map((_, i) => i);
  const preferred = order.filter((i) => fits(profile, root, i, dialogTitle));
  const ranked = [...preferred, ...order.filter((i) => !preferred.includes(i))];
  const skipped = ranked.filter(isListed);
  const choice = ranked.find((i) => !isListed(i));

  if (choice === undefined) {
    return {
      index: ranked[0],
      reason: tr(
        'All entries in your profile seem to be added already; please check which one this popup is for',
        '档案里的条目看起来都已经添加过了,请确认这次要填哪一条',
      ),
    };
  }
  const notes: string[] = [];
  if (skipped.length) notes.push(tr(`Skipped ${skipped.length} already on the page`, `页面上已有 ${skipped.length} 条,已跳过`));
  if (preferred.length < items.length && preferred.includes(choice)) notes.push(tr('Picked by popup type', '按弹窗类型挑选'));
  return { index: choice, reason: notes.join(tr('; ', ';')) };
}
