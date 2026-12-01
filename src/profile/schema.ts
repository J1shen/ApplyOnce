import { z } from 'zod';

// 主档案。所有字段都是必填字符串(未知就是空串),这样同一套 schema
// 既能校验本地存储,也能直接作为简历抽取的结构化输出格式。
// 刻意不包含护照号、SSN、银行卡等敏感标识:这些永远由用户手填。

export const AddressSchema = z.object({
  line1: z.string(),
  line2: z.string(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
  country: z.string(),
});

export const PersonalSchema = z.object({
  /** 称谓:Mr / Ms / Mdm / Dr */
  salutation: z.string(),
  firstName: z.string(),
  middleName: z.string(),
  lastName: z.string(),
  preferredName: z.string(),
  nativeName: z.string(),
  /** 护照上的姓名,姓大写在前,例如 WANG Xiaoming(新加坡等地的表格常要求) */
  passportName: z.string(),
  email: z.string(),
  phone: z.string(),
  /** YYYY-MM-DD */
  birthDate: z.string(),
  gender: z.string(),
  citizenship: z.string(),
  countryOfBirth: z.string(),
  cityOfBirth: z.string(),
  firstLanguage: z.string(),
  /** 新加坡表格常问的种族,华人填 Chinese */
  race: z.string(),
  religion: z.string(),
  maritalStatus: z.string(),
  linkedin: z.string(),
});

export const EducationSchema = z.object({
  institution: z.string(),
  country: z.string(),
  city: z.string(),
  degree: z.string(),
  major: z.string(),
  minor: z.string(),
  /** YYYY-MM */
  startDate: z.string(),
  /** YYYY-MM,预计毕业时间也填这里 */
  endDate: z.string(),
  gpa: z.string(),
  gpaScale: z.string(),
  rank: z.string(),
  /** 荣誉学位等级,例如 First Class Honours;国内学位一般留空 */
  honours: z.string(),
});

export const TestScoreSchema = z.object({
  total: z.string(),
  reading: z.string(),
  listening: z.string(),
  speaking: z.string(),
  writing: z.string(),
  verbal: z.string(),
  quant: z.string(),
  /** YYYY-MM-DD */
  date: z.string(),
  registrationNumber: z.string(),
});

export const TestsSchema = z.object({
  toefl: TestScoreSchema,
  ielts: TestScoreSchema,
  gre: TestScoreSchema,
  gmat: TestScoreSchema,
  duolingo: TestScoreSchema,
});

export const ExperienceSchema = z.object({
  kind: z.enum(['work', 'research', 'internship', 'other']),
  organization: z.string(),
  title: z.string(),
  city: z.string(),
  country: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  description: z.string(),
});

export const RecommenderSchema = z.object({
  /** Prof. / Dr. / Mr. / Ms. */
  salutation: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  title: z.string(),
  organization: z.string(),
  email: z.string(),
  phone: z.string(),
  relationship: z.string(),
  /** 认识几年,填数字 */
  yearsKnown: z.string(),
});

/** 紧急联系人(Next of Kin),新加坡学校必填 */
export const NextOfKinSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  relationship: z.string(),
  email: z.string(),
  phone: z.string(),
});

export const CustomFieldSchema = z.object({
  label: z.string(),
  value: z.string(),
});

export const ProfileSchema = z.object({
  personal: PersonalSchema,
  address: AddressSchema,
  education: z.array(EducationSchema),
  tests: TestsSchema,
  experience: z.array(ExperienceSchema),
  recommenders: z.array(RecommenderSchema),
  nextOfKin: NextOfKinSchema,
  custom: z.array(CustomFieldSchema),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type Education = z.infer<typeof EducationSchema>;
export type Experience = z.infer<typeof ExperienceSchema>;
export type Recommender = z.infer<typeof RecommenderSchema>;
export type TestScore = z.infer<typeof TestScoreSchema>;
export type TestKey = keyof Profile['tests'];

const blank = <T extends z.ZodObject>(schema: T): z.infer<T> =>
  Object.fromEntries(Object.keys(schema.shape).map((k) => [k, ''])) as z.infer<T>;

export const emptyEducation = (): Education => blank(EducationSchema);
export const emptyExperience = (): Experience => ({ ...blank(ExperienceSchema), kind: 'work' });
export const emptyRecommender = (): Recommender => blank(RecommenderSchema);
export const emptyTestScore = (): TestScore => blank(TestScoreSchema);

export function emptyProfile(): Profile {
  return {
    personal: blank(PersonalSchema),
    address: blank(AddressSchema),
    education: [],
    tests: {
      toefl: emptyTestScore(),
      ielts: emptyTestScore(),
      gre: emptyTestScore(),
      gmat: emptyTestScore(),
      duolingo: emptyTestScore(),
    },
    experience: [],
    recommenders: [],
    nextOfKin: blank(NextOfKinSchema),
    custom: [],
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 把模板里有的键从 input 取过来(只收字符串),其余忽略。 */
function mergeShape<T extends Record<string, unknown>>(template: T, input: unknown): T {
  if (!isRecord(input)) return template;
  const out: Record<string, unknown> = { ...template };
  for (const [key, def] of Object.entries(template)) {
    const v = input[key];
    if (typeof def === 'string' && typeof v === 'string') out[key] = v;
    else if (typeof def === 'string' && typeof v === 'number') out[key] = String(v);
    else if (isRecord(def)) out[key] = mergeShape(def, v);
  }
  return out as T;
}

/** 把任意来源的数据(旧版本存储、导入的 JSON)整理成完整合法的档案。 */
export function normalizeProfile(input: unknown): Profile {
  const base = emptyProfile();
  if (!isRecord(input)) return base;
  const arr = <T extends Record<string, unknown>>(v: unknown, make: () => T): T[] =>
    Array.isArray(v) ? v.map((item) => mergeShape(make(), item)) : [];
  const profile: Profile = {
    personal: mergeShape(base.personal, input.personal),
    address: mergeShape(base.address, input.address),
    education: arr(input.education, emptyEducation),
    tests: mergeShape(base.tests, input.tests),
    experience: arr(input.experience, emptyExperience),
    recommenders: arr(input.recommenders, emptyRecommender),
    nextOfKin: mergeShape(base.nextOfKin, input.nextOfKin),
    custom: arr(input.custom, () => ({ label: '', value: '' })),
  };
  for (const e of profile.experience) {
    if (!['work', 'research', 'internship', 'other'].includes(e.kind)) e.kind = 'work';
  }
  return ProfileSchema.parse(profile);
}
