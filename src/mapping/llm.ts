import { z } from 'zod';
import type { FieldDescriptor } from '../types';
import type { Profile } from '../profile/schema';
import { flattenProfile } from '../profile/paths';
import { describeError } from '../llm/client';
import { askStructured, type Llm } from '../llm/structured';
import type { LlmContext, LlmDecision, LlmMapper } from './engine';
import { outputLanguage, tr } from '../i18n';

// 规则认不出的字段交给 Claude:只发字段描述和档案里有值的项,
// 让它从档案项里选,不许自己编值。结果再由 engine.ts 逐条校验。

const FORMATS = ['raw', 'fullName', 'phoneIntl', 'fullStreet', 'YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM', 'MM/YYYY', 'YYYY', 'MM', 'DD'] as const;

export const LlmOutputSchema = z.object({
  mappings: z.array(
    z.object({
      fieldId: z.string(),
      action: z.enum(['fill', 'needs_user', 'skip']),
      profilePath: z.string().nullable(),
      format: z.enum(FORMATS).nullable(),
      optionValue: z.string().nullable(),
      confidence: z.enum(['high', 'medium', 'low']),
      reason: z.string(),
    }),
  ),
});

/** reason 会显示给用户,用界面语言写:请求时才生成 */
export const systemPrompt = () => `You help an applicant fill a university graduate-school application form. You receive the form fields that simple rules could not match, and the applicant's saved profile as a list of {path, label, value} entries.

For every field, decide one action:
- "fill": the field asks for information that is in the profile. Set profilePath to the exact path of that profile entry. The value written into the form always comes from that entry; you never write values yourself.
- "needs_user": the applicant must answer personally: essays and short-answer questions, opinions, plans, consent or certification, signatures, "how did you hear about us", fee or payment questions, or yes/no questions about the applicant that the profile does not state.
- "skip": the profile has no matching information.

Rules:
- Never guess. If no profile entry clearly answers the field, use "skip" or "needs_user".
- Repeated groups (several schools, jobs, recommenders): education[0] is the first school in the profile, and so on. Use section titles and field order to pick the index. Fields with inDialog are in a popup that adds one entry at a time; dialogEntries says which entry the popup is for (for example {"recommenders": 1} means recommenders[1]). Use that index, and choose options based on that entry's values.
- help is instruction text shown near the field; follow it when choosing the format.
- format says how to render the profile value: "raw" as stored; "fullName" joins first, middle and last name of the person at that path; "phoneIntl" writes a phone number as +CountryCode-Number (use when the field asks for a country code); "fullStreet" joins address lines 1 and 2 for a multi-line street box; date formats (profile dates are stored as YYYY-MM-DD or YYYY-MM): "YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM", "MM/YYYY", "YYYY", "MM" (month only), "DD" (day only). Pick the one the field's label, placeholder or options call for; use "raw" for non-dates.
- For select and radio fields, set optionValue to the exact "value" of the option that matches the profile value (for example profile "China" with option "China, People's Republic of"). If none matches, use "skip". For other fields, optionValue is null.
- confidence: "high" only when the match is unambiguous; "low" when it is a reasonable but uncertain reading.
- reason: one short sentence in ${outputLanguage()} explaining the decision.
- Return exactly one mapping per field id you were given.`;

const MAX_OPTIONS = 300;
const CHUNK = 50;

function compactField(f: FieldDescriptor) {
  return {
    id: f.id,
    type: f.kind,
    label: f.label,
    section: f.section || undefined,
    name: f.name && f.name.length <= 60 ? f.name : undefined,
    placeholder: f.placeholder || undefined,
    help: f.help || undefined,
    inDialog: f.inDialog || undefined,
    required: f.required || undefined,
    options: f.options.length
      ? f.options.slice(0, MAX_OPTIONS).map((o) => ({ value: o.value, label: o.label.slice(0, 80) }))
      : undefined,
  };
}

export function buildUserMessage(fields: FieldDescriptor[], profile: Profile, ctx?: LlmContext): string {
  const entries = flattenProfile(profile).map((e) => ({ path: e.path, label: e.label, value: e.value.slice(0, 300) }));
  const dialogEntries = ctx && Object.keys(ctx.dialogEntries).length ? ctx.dialogEntries : undefined;
  return JSON.stringify({ fields: fields.map(compactField), profile: entries, dialogEntries });
}

export function makeLlmMapper(llm: Llm): LlmMapper {
  const runChunk = async (fields: FieldDescriptor[], profile: Profile, ctx?: LlmContext): Promise<LlmDecision[]> => {
    const out = await askStructured(llm, {
      title: tr(`Match ${fields.length} field(s) the rules didn't recognise`, `识别规则没认出的 ${fields.length} 个字段`),
      system: systemPrompt(),
      messages: [{ role: 'user', content: buildUserMessage(fields, profile, ctx) }],
      schema: LlmOutputSchema,
      errors: {
        refusal: tr('The model refused to process this request', '模型拒绝处理这次请求'),
        maxTokens: tr('Too many fields; the model output was cut off', '字段太多,模型输出被截断'),
      },
    });
    return out.mappings;
  };

  return async (fields, profile, ctx) => {
    // 复制粘贴方式只来回一次:不分批
    const size = llm.kind === 'manual' ? Math.max(fields.length, 1) : CHUNK;
    const chunks: FieldDescriptor[][] = [];
    for (let i = 0; i < fields.length; i += size) chunks.push(fields.slice(i, i + size));
    try {
      const all = await Promise.all(chunks.map((c) => runChunk(c, profile, ctx)));
      return all.flat();
    } catch (e) {
      throw new Error(describeError(e));
    }
  };
}
