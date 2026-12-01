// 页面扫描、映射、填充三步之间传递的数据结构。

import type { Lang } from './i18n';

export type FieldKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'date'
  | 'month'
  | 'email'
  | 'tel'
  | 'number';

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldDescriptor {
  /** 扫描时写到元素上的 data-applyonce-id,填充时用它找回元素 */
  id: string;
  kind: FieldKind;
  name: string;
  domId: string;
  autocomplete: string;
  label: string;
  /** 所在区块标题,例如 "Academic History" 或 "Recommender 2" */
  section: string;
  placeholder: string;
  required: boolean;
  /** select 的选项,或 radio 组的各个选项 */
  options: FieldOption[];
  maxLength: number | null;
  currentValue: string;
  /** 护照号、SSN、银行卡这类字段:永远不填,留给用户 */
  sensitive: boolean;
  /** 平台适配器给出的额外线索(例如 Slate 的 data-export) */
  hint: string;
  /** 字段附近的填写说明,例如 "请按 +国家码-号码 格式填写" */
  help: string;
  /** 在弹窗里(点 "Add Employer" 之类打开的),弹窗一次只填列表里的一条 */
  inDialog: boolean;
  /** 带搜索建议的输入框(role=combobox):只写入文字可能不算选中,要从下拉建议里点选 */
  combobox?: boolean;
}

export interface ScanResult {
  fields: FieldDescriptor[];
  url: string;
  title: string;
  /** 弹窗以外的页面文字:用来判断哪些条目已经添加过 */
  listedText: string;
}

export type ValueFormat =
  | 'raw'
  | 'fullName'
  /** +86-13800000000:国家码和号码用连字符隔开 */
  | 'phoneIntl'
  /** 地址第一行和第二行合并,用于多行的街道地址框 */
  | 'fullStreet'
  /** 排名 "5/120" 拆开填:名次 5 */
  | 'rankPosition'
  /** 排名 "5/120" 拆开填:总人数 120 */
  | 'rankSize'
  | 'YYYY-MM-DD'
  | 'MM/DD/YYYY'
  | 'DD/MM/YYYY'
  | 'YYYY-MM'
  | 'MM/YYYY'
  | 'YYYY'
  | 'MM'
  | 'DD';

export interface MappingDecision {
  /** 档案路径,例如 personal.firstName、education[1].institution */
  profilePath: string;
  format: ValueFormat;
  /** 下拉/单选时 LLM 选中的选项值;只有档案值没变时才复用 */
  optionValue?: string | null;
  profileValueAtDecision?: string;
}

export type MappingSource = 'adapter' | 'rule' | 'llm' | 'cache' | 'user';

export type MappingStatus = 'fill' | 'skip' | 'needs_user' | 'sensitive';

export type Confidence = 'high' | 'medium' | 'low';

export interface MappingResult {
  fieldId: string;
  status: MappingStatus;
  source: MappingSource | null;
  decision: MappingDecision | null;
  /** 实际要写入的值:select/radio 为选项 value,checkbox 为 'true'/'false' */
  value: string;
  /** 给人看的值:select/radio 为选项文字 */
  displayValue: string;
  confidence: Confidence;
  reason: string;
  /** 下拉选项里暂时找不到对应值:可能要等别的字段(如国家)填完后选项才会更新,重新扫描一次可补填 */
  retryable?: boolean;
  /** 填入后还需要你做的一步,例如从搜索建议里点选 */
  note?: string;
}

export interface FillItem {
  fieldId: string;
  value: string;
}

export interface FillOutcome {
  fieldId: string;
  ok: boolean;
  error?: string;
}

export interface FillResponse {
  outcomes: FillOutcome[];
  /** 填完后页面上新出现的字段数(选了某个选项才显示的问题),大于 0 时提示重新扫描 */
  newFields: number;
}

export type HighlightState = 'filled' | 'low' | 'attention';

// 侧边栏和页面内脚本之间的消息
export type ContentMessage =
  | { type: 'applyonce:scan' }
  | { type: 'applyonce:fill'; items: FillItem[]; lang?: Lang }
  | { type: 'applyonce:highlight'; states: Record<string, HighlightState> }
  | { type: 'applyonce:clear' }
  | { type: 'applyonce:focus'; fieldId: string };
