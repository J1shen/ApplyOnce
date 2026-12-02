# ApplyOnce — 大学网申自动填写

[English](README.md) | **简体中文**

ApplyOnce 是一个专为**大学申请**设计的 Chrome 插件。你在本机维护一份申请档案,打开学校的网申页面后,插件识别页面上的字段、对应到档案、给出预览,只填你确认过的项。它还能从成绩单、标化成绩单、简历和推荐信自动整理出这份档案,并根据你自己的资料起草网申里的短问答。**它不会点提交、保存、下一步或付款,这些永远由你自己点。**

![ApplyOnce 填写研究生网申的个人信息页:页面上已填的字段用绿框标出,侧边栏列出每个字段和值的来源](docs/screenshots/filled.png)
<sub>点「填入所选」之后:绿框是已填的,红框留给你自己处理。页面是 NUS 研究生网申的结构,申请人是虚构的。截图是英文界面,插件可切换中文。</sub>

> **不是求职投递工具。** GitHub 上还有好几个同名 "ApplyOnce" 项目,据我们所知都是做求职申请的(Workday、Greenhouse、LinkedIn 等)。本项目和它们无关,是围绕大学申请的需要来设计的:Slate 等招生网申系统、带 GPA 和排名的教育经历、标化考试(TOEFL、IELTS、GRE)、推荐人、项目选择,以及有字数限制的文书问题。

> 状态:研究生申请的可用原型。字段识别已按 NUS GDA3(Slate)真实网申页面结构校准,详见[已知限制](#已知限制)。

## 路线图

重点是大学申请:支持更多招生系统,覆盖申请里的更多部分。

- [ ] 更多研究生申请系统:CollegeNET、Liaison(CAS)、ApplyWeb,以及更多学校的 Slate
- [ ] 本科申请:Common App、UCAS 和各校自己的网申
- [ ] 多页网申:跨栏目保留上下文,中断后接着填
- [ ] 文件上传字段:经你确认后把成绩单、简历、成绩报告放进上传框
- [ ] 针对项目的回答:根据项目页面和你自己的资料起草 "Why this programme?" 一类的回答
- [ ] 推荐人进度:每所学校哪些推荐人已邀请、哪些推荐信已提交
- [ ] 可选的多设备同步,同样不经过保存你数据的 ApplyOnce 服务器
- [ ] 以后可能:求职申请系统(Workday、Greenhouse、Lever),复用同一份档案、扫描器和安全规则

> **欢迎合作。** 想给你所申请学校的网申系统加支持、分享某个网申页面的结构,或者只是在自己的申请里试用,欢迎[开 issue](https://github.com/J1shen/ApplyOnce/issues),或看[参与贡献](#参与贡献)。

## 功能

### 填写网申表格

![扫描预览:写入页面之前,侧边栏列出每个识别到的字段、拟填的值、在档案里的来源和置信度](docs/screenshots/scan-preview.png)

- **扫描、预览、填入。** 在侧边栏点「扫描本页」,每个字段都会对应到档案里的一项并标出把握程度;点「填入已勾选」之前,可以改任何值或改对应关系。
- **页面高亮。** 绿框:已填。黄框:把握不大,或者还要你手动一步(比如从建议列表里点选学校)。红框:需要你处理(证件号码、条款勾选、没对上的必填项)。
- **先规则,后 AI。** 常见字段由规则在本地免费识别;只有规则认不出的字段才交给 AI,而且 AI 只能从档案里已有的值里选。
- **按网站记忆。** AI 的识别结果和你的手动修正按网站记住,同一页面下次不再调用 AI。
- **弹窗式添加。** 在一条条添加的系统里(「Add Referee」「Add Institution」),插件会判断当前弹窗该填档案里的哪一条,并跳过页面上已经列出的条目。
- **联动字段。** 填完后如果出现了新问题,或者另一个下拉的选项变了(比如随国家变化的省份列表),会提示你重新扫描。

### 用资料自动建档案

<img src="docs/screenshots/documents.png" width="360" alt="上传资料压缩包后的档案页:每个文件被识别为简历、成绩单、推荐信、考试成绩或文书,并显示提取进档案的项数">

- **上传一次,自动填好。** 在「档案」页点「上传资料,自动填档案」,上传简历、成绩单、考试成绩单(PDF 或截图)、证书、推荐信或文书草稿。支持 PDF、JPG/PNG、Word(`.docx`)、TXT、Markdown 和 **zip 压缩包**。
- **多份资料一起识别。** 一次上传的文件放在一起读:资料冲突时以官方文件(成绩单、成绩报告、护照)为准,而不是简历;GPA 和排名可以从成绩单来,推荐人信息可以从推荐信来。
- **只补空白。** 档案里已有的内容不会被覆盖;两份资料里的同一段学历会合并而不是重复。检查后由你点「保存档案」。
- **文件类型和提醒。** 每个文件会标出类型(简历、成绩单、考试成绩、推荐信等),AI 还会列出需要你核对的地方,比如成绩单没写累计 GPA、日期重叠。
- **空白模板。** 在「档案」页下载 `ApplyOnce-template.zip`(也在 [`templates/`](templates/) 里),填好 `profile.md` 和 `essay-notes.md`,把你的资料放进同一个文件夹,压缩后上传。

### 问答题与文书草稿

![「Describe your research interests」的 AI 草稿:字数、依据、还缺的信息,以及快捷改写按钮](docs/screenshots/essay-draft.png)

- **只依据你的资料起草。** 没填的文本题或问答题旁边有「AI 建议」,AI 根据你自己的资料、档案和补充说明起草,遵守页面上写的字数或字符上限。资料里没有依据的内容会留成 `[add: why this programme]` 这样的占位符,缺的信息列在草稿下方。
- **交互修改。** 可以直接改草稿,也可以提要求(「多写一点实习」),或者直接补充信息(「项目是 MSc Data Science」),对应的占位符会被填上。快捷操作:「更简洁」「更具体」「更正式」「多讲科研」「缩到上限内」。每次改写都存成一个版本,可以切回去。
- **用上成绩单。** 上传的成绩单里的课程名和成绩可以用来回答 "relevant coursework" 这类问题。

### 申请进度
每所学校的截止日期、状态和待办清单。需要你自己写的问题可以一键加入待办。

### 界面
默认英文,侧边栏右上角「EN / 中文」可切换到中文。AI 写的说明跟随界面语言。

## 支持的网申系统

| 学校 / 系统 | 地址 | 平台 | 状态 |
|---|---|---|---|
| NUS 研究生申请(GDA3) | `gradapp.nus.edu.sg/apply` | Slate | 个人信息、紧急联系人、本科学历、推荐人弹窗按真实页面结构测试 |
| NTU 研究生申请 | `gradadmissions.ntu.edu.sg/apply` | Slate | 同一套 Slate 规则,字段未单独核对 |
| NTU 授课型硕士(COAL) | `apps.ntu.edu.sg/COAL` | OutSystems | 只用通用规则,未验证 |
| 其他 Slate 网申 | `<学校>/apply` | Slate | 通用 Slate 规则 |
| 其他网页表单 | | | 通用规则 + AI 兜底 |

针对 Slate 的处理包括:Slate 标准字段标识(`data-export`,如 `sys:school:gpa`)、新加坡特有字段(称谓、护照姓名、种族、紧急联系人)、`+国家码-号码` 的电话格式、`.sg`/`.uk` 网站上日在前的日期、带搜索建议的学校名输入框,以及条件题。

## 工作原理

1. **扫描。** 只在你点「扫描本页」时注入页面脚本,读取每个可见、可填的字段及其标签、所在区块、选项和说明文字。
2. **对应。** 规则按区块上下文(*推荐人*区块里的 "First Name" 属于推荐人)、标签关键词、`autocomplete` 属性和平台字段标识来对应。日期和下拉选项在本地格式化和匹配。
3. **AI 兜底(可选)。** 规则认不出的字段连同档案里有值的项一起发给模型。模型只能选择档案里已有的项;每个结果都在本地校验,不存在的档案项或选项会被丢掉。
4. **填入。** 用原生 setter 写值并触发 `input`/`change`/`blur` 事件,让页面自己的脚本有反应,然后高亮。

## 安装

需要 Node.js 24 或更新版本。

```bash
npm install
npm run build
```

1. 打开 `chrome://extensions`,打开右上角「开发者模式」。
2. 点「加载已解压的扩展程序」,选择 `.output/chrome-mv3` 文件夹。
3. 在扩展菜单里把 ApplyOnce 固定到工具栏,点图标打开侧边栏。

Chrome 是从这个文件夹加载插件的,请放在长期保留的位置。重新构建后,在扩展页点一下插件的刷新按钮。

## AI 配置(可选)

在侧边栏「设置」里选择接口:

| 接口 | 填什么 | 说明 |
|---|---|---|
| Anthropic 官方 API key | 你的 key;接口地址留空 | 默认模型 Claude Opus 5.5,也可选 Sonnet 5.5、Haiku 5.5 |
| 网关 token | 网关地址和 token(相当于 `ANTHROPIC_BASE_URL` 和 `ANTHROPIC_AUTH_TOKEN`) | 兼容 Anthropic API 的网关都行。网关上的非 Claude 模型(如 `deepseek-v4.1-flash`)也能用:PDF 在本机用 pdf.js 转成文字,图片会跳过 |
| OpenAI API key | 你的 key;接口地址可选 | 走 Responses API,结构化输出用严格 JSON schema。默认模型 GPT-5 |
| 复制粘贴 | 不用填 | 不需要 API key。插件给出一段提示,你贴到 Claude.ai 或 ChatGPT,再把回复贴回来,插件会检查格式 |
| 仅规则 | 不用填 | 资料完全不出本机 |

「保存并测试连接」最多等 60 秒;接口或网关忙时会显示服务端的原话。填写时会检查明显的错误(比如把 OpenAI 的 key 填进了 Anthropic),保存时会自动修正常见的粘贴错误;「复制诊断信息」会生成一份不含 key 的设置摘要,方便排查。

## 隐私与安全

- 档案、资料、设置和申请进度只存在你的浏览器里(`chrome.storage.local`),没有 ApplyOnce 的服务器。
- 开启 AI 时,数据只发给你配置的接口:识别字段时发送认不出的字段描述和档案里有值的项;提取档案时发送你上传的资料;起草问答时发送勾了「写问答用」的资料。证件、考试成绩单和推荐信默认不用于起草。
- 护照号、身份证号、签证号、银行卡号等号码不会从资料里提取,也不会被填入。
- 插件不会点提交、保存、下一步、付款或「发送给推荐人」之类的按钮。
- 文书草稿只是起点。请改成你自己的话,并留意各校对 AI 辅助写作的规定。

## 开发

```bash
npm run dev          # 开发构建,自动打开带插件的 Chromium
npm run build        # 生产构建到 .output/chrome-mv3
npm run compile      # 类型检查
npm test             # 单元测试(Vitest)
npm run test:e2e     # 构建后在 Chromium 里跑端到端测试,AI 接口用本地假服务(Playwright)
npm run screenshots  # 重新生成 docs/screenshots 里的 README 截图(先 npm run build)
```

真实接口测试默认跳过,会产生少量费用:

```bash
APPLYONCE_LIVE=1 ANTHROPIC_API_KEY=... npx vitest run tests/live
APPLYONCE_LIVE=1 ANTHROPIC_BASE_URL=... ANTHROPIC_AUTH_TOKEN=... npx vitest run tests/live
```

测试数据全部是虚构的。`fixtures/sample-applicant-pack.zip` 是一位虚构申请人的资料(简历、成绩单、推荐信、托福成绩截图、笔记;用 `node scripts/make-sample-doc.mjs` 重新生成)。`fixtures/captures/` 是 NUS GDA3 真实页面的结构,所有填写过的值都已去掉(用 `node scripts/expand-captures.mjs` 展开)。

### 目录结构

```
entrypoints/
  background.ts      点工具栏图标打开侧边栏
  content.ts         页面脚本,只在点「扫描本页」时注入
  sidepanel/         侧边栏界面:填表、档案、进度、设置
src/
  scanner/           识别字段、标签和区块
  filler/            写值、触发事件、高亮
  mapping/           规则、格式、选项匹配、映射引擎、AI 兜底
  profile/           档案结构、从资料提取和合并
  llm/               Anthropic、OpenAI、纯文字模型和复制粘贴接口;问答草稿
  materials.ts       资料库(zip、Word、图片、PDF)
  pdfText.ts         本机提取 PDF 文字
  tracker/           申请进度
templates/           空白档案模板
fixtures/            测试页面和虚构的示例资料
tests/               单元测试(tests/live 为真实接口测试)
e2e/                 端到端测试
```

## 已知限制

- 字段识别是在抓取下来的页面结构上测试的;页面自己的脚本(联动下拉、条件题)在测试里是模拟的。NTU 的页面还没有抓取过。
- 资料里没有依据的项会留给你:居民身份、是否校友、授课语言、全日制/非全日制、校区、资助来源、学科大类勾选、语言水平自评。
- 带搜索建议的学校名输入框,填入后需要你在页面上点选一项。
- 资料库限制:单个文件 10 MB、单张图片 5 MB、总共 20 MB。旧版 `.doc` 和 HEIC 照片要先转格式;Word 文件只取文字。
- Claude.ai、ChatGPT 的订阅登录不能给第三方插件用;请用 API key、网关或复制粘贴方式。
- 不处理文件上传字段和 iframe 里的表单。弹窗要先打开再扫描。

## 参与贡献

欢迎贡献和合作,尤其是:

- **网申系统的页面结构**:抓取表单结构并去掉所有填写过的值(参考 `fixtures/captures/` 和 `scripts/expand-captures.mjs`),连同测试一起提 pull request。
- **识别规则**:对认错的字段补规则,并附上能复现问题的测试。
- **界面翻译**:英文、中文以外的语言。

较大的改动请先开 issue 讨论。issue、测试数据和 pull request 里请不要包含真实的个人信息、API key 或 token。

## 许可证

[MIT](LICENSE)

## 免责声明

ApplyOnce 是独立项目,与任何大学、Technolution(Slate)、Anthropic 或 OpenAI 均无关联,也未获其认可。提交申请前请自行核对所有内容。
