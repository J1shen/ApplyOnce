# ApplyOnce — autofill for university applications

**English** | [简体中文](README.zh-CN.md)

ApplyOnce is a Chrome extension built for **university admissions**. You keep one application profile on your own computer; on a school's application portal, ApplyOnce recognizes the fields, maps them to your profile, shows you a preview, and fills the ones you approve. It also builds that profile from your transcripts, test score reports, resume and recommendation letters, and drafts the short-answer questions from your own materials. **It never clicks submit, save, next or pay. You always do that yourself.**

![ApplyOnce filling the personal information page of a graduate application: filled fields outlined in green on the page, the side panel listing each field and where its value came from](docs/screenshots/filled.png)
<sub>After *Fill selected*: green fields were filled, red ones are left for you. The page has the structure of the NUS graduate application; the applicant is fictional.</sub>

> **Not a job-application tool.** Several other projects share the name "ApplyOnce"; as far as we know they all target job applications (Workday, Greenhouse, LinkedIn and similar). This project is unrelated to them. It is designed around what university applications need: admissions portals such as Slate, education history with GPA and class rank, standardized tests (TOEFL, IELTS, GRE), referees, programme choices, and essay questions with word limits.

> Status: working prototype for graduate admissions. Field recognition is calibrated against the real NUS GDA3 (Slate) application pages; see [Limitations](#limitations).

## Roadmap

The focus is university applications: covering more admissions systems and more of each application.

- [ ] More graduate admissions systems: CollegeNET, Liaison (CAS), ApplyWeb, and more Slate deployments
- [ ] Undergraduate applications: Common App, UCAS and school-specific portals
- [ ] Multi-page applications: carry context across sections and resume where you left off
- [ ] File upload fields: attach your transcript, CV or score report to upload inputs, with your confirmation
- [ ] Programme-specific answers: draft "Why this programme?" answers from the programme page plus your own materials
- [ ] Referee tracking: which recommenders have been invited and which letters have arrived, per school
- [ ] Optional sync between devices, still without an ApplyOnce server holding your data
- [ ] Later, possibly: job application systems (Workday, Greenhouse, Lever), reusing the same profile, scanner and safety rules

> **Collaborators welcome.** If you want to add support for your university's application system, share the structure of a portal you are applying through, or just try it on your own applications, [open an issue](https://github.com/J1shen/ApplyOnce/issues) or see [Contributing](#contributing).

## Features

### Fill application forms

![Scan preview: the side panel lists each recognized field with the proposed value, its source in the profile and a confidence level, before anything is written to the page](docs/screenshots/scan-preview.png)

- **Scan, preview, fill.** Click *Scan this page* in the side panel. Each field is matched to a profile item with a confidence level; you can edit any value or change the mapping before clicking *Fill selected*.
- **On-page highlights.** Green: filled. Yellow: low confidence, or needs a manual step (for example picking a school from a suggestion list). Red: needs you (identity numbers, consent boxes, unmatched required fields).
- **Rules first, AI as fallback.** Rules handle common fields offline and for free; only unrecognized fields go to the AI, which may only pick values that already exist in your profile.
- **Per-site memory.** AI results and your manual corrections are remembered per website, so the same page does not call the AI again.
- **Dialog-based lists.** On systems that add entries one at a time ("Add Referee", "Add Institution"), ApplyOnce works out which profile entry the open dialog is for and skips entries already listed on the page.
- **Dependent fields.** If filling a field reveals new questions or changes another dropdown's options (for example a region list that depends on the country), it tells you to scan again.

### Build your profile from documents

<img src="docs/screenshots/documents.png" width="360" alt="Profile tab after uploading a zip of documents: each file classified as resume, transcript, recommendation letter, test scores or essay, with a summary of the items extracted into the profile">

- **Upload once, fill automatically.** In the Profile tab, click *Upload files to fill your profile* and add a resume, transcripts, test score reports (PDF or screenshot), certificates, recommendation letters or essay drafts. PDF, JPG/PNG, Word (`.docx`), TXT, Markdown and **zip archives** are accepted.
- **Cross-document extraction.** All files from one upload are read together. Official documents (transcript, score report, passport) win over a resume when they disagree; GPA and class rank can come from a transcript; referee details from a recommendation letter.
- **Merges into blanks only.** Existing profile values are never overwritten. The same degree from two documents is merged rather than duplicated. You review and click *Save profile*.
- **Document types and notes.** Each file is classified (resume, transcript, test report, recommendation letter, and so on), and the AI lists anything you should check, such as a missing cumulative GPA or overlapping dates.
- **Blank template.** Download `ApplyOnce-template.zip` from the Profile tab (also in [`templates/`](templates/)), fill in `profile.md` and `essay-notes.md`, add your documents to the folder, zip it and upload.

### Draft essay and short-answer questions

![An AI draft for &quot;Describe your research interests&quot;, with the word count, what it was based on, the facts still missing, and quick revision buttons](docs/screenshots/essay-draft.png)

- **Grounded drafts.** For an unfilled text or essay question, *AI suggestion* drafts an answer from your own documents, profile and notes, within the word or character limit stated on the page. Anything the materials do not support becomes a placeholder such as `[add: why this programme]`, and the missing facts are listed below the draft.
- **Interactive revision.** Edit the draft directly, ask for changes ("more on the internship"), or supply facts ("the programme is MSc Data Science") and the matching placeholders are filled. Quick actions: *More concise*, *More specific*, *More formal*, *More on research*, *Fit the limit*. Every revision is kept as a version you can go back to.
- **Transcript-aware.** Course names and grades on an uploaded transcript can be used for questions such as "relevant coursework".

### Track applications
Deadlines, status and a to-do list per school. Questions that need your own writing can be added to the to-do list in one click.

### Interface
English by default, with a Chinese switch (*EN / 中文*) in the side panel. AI-written explanations follow the interface language.

## Supported application systems

| School / system | URL | Platform | Status |
|---|---|---|---|
| NUS graduate admissions (GDA3) | `gradapp.nus.edu.sg/apply` | Slate | Personal particulars, next of kin, undergraduate education and referee dialogs tested against the real page structure |
| NTU graduate admissions | `gradadmissions.ntu.edu.sg/apply` | Slate | Same Slate rules; fields not checked individually |
| NTU coursework master's (COAL) | `apps.ntu.edu.sg/COAL` | OutSystems | Generic rules only; not verified |
| Other Slate applications | `<school>/apply` | Slate | Generic Slate rules |
| Other web forms | | | Generic rules plus AI fallback |

Slate-specific handling includes Slate's standard field IDs (`data-export`, for example `sys:school:gpa`), Singapore-specific fields (salutation, name as in passport, race, next of kin), `+country-number` phone formats, day-first dates on `.sg`/`.uk` sites, searchable school-name fields, and conditional questions.

## How it works

1. **Scan.** A content script, injected only when you click *Scan this page*, reads every visible, enabled field with its label, section, options and help text.
2. **Map.** Rules match fields using section context (a "First Name" under *Referee* belongs to the referee), label keywords, `autocomplete` attributes and platform field IDs. Dates and dropdown options are formatted and matched locally.
3. **AI fallback (optional).** Fields the rules cannot place are sent to the model together with your non-empty profile items. The model can only choose an existing profile path; every answer is validated locally, and invalid paths or options are discarded.
4. **Fill.** Values are written with native setters and `input`/`change`/`blur` events so the page's own scripts react, then highlighted.

## Installation

Requires Node.js 24 or later.

```bash
npm install
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `.output/chrome-mv3` folder.
3. Pin ApplyOnce from the extensions menu and click its icon to open the side panel.

Chrome loads the extension from that folder, so keep it somewhere permanent. After rebuilding, click the extension's reload button.

## AI configuration (optional)

Open **Settings** in the side panel and choose a provider:

| Provider | What to enter | Notes |
|---|---|---|
| Anthropic API key | Your key; leave the API address empty | Default model: Claude Opus 5.5 (Sonnet 5.5 and Haiku 5.5 available) |
| Gateway token | Gateway address and token (the equivalents of `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN`) | Any gateway compatible with the Anthropic API. Non-Claude models the gateway offers (for example `deepseek-v4.1-flash`) also work: PDFs are converted to text locally with pdf.js and images are skipped |
| OpenAI API key | Your key; API address optional | Uses the Responses API with strict JSON schema output. Default model: GPT-5 |
| Copy & paste | Nothing | No API key needed. ApplyOnce gives you a prompt to paste into Claude.ai or ChatGPT and validates the reply you paste back |
| Rules only | Nothing | Nothing leaves your computer |

*Save and test connection* waits at most 60 seconds and shows the server's own message if the API or gateway is busy. Settings are checked as you type (for example an OpenAI key entered as an Anthropic key), common paste mistakes are fixed on save, and *Copy diagnostics* produces a summary without the key for troubleshooting.

## Privacy and safety

- Your profile, documents, settings and tracker are stored only in your browser (`chrome.storage.local`). There is no ApplyOnce server.
- With AI enabled, data goes only to the provider you configure: unrecognized field descriptions and non-empty profile items when mapping; your documents when extracting a profile; documents marked *For drafts* when drafting an answer. ID documents, test score reports and recommendation letters are not used for drafts by default.
- Passport, national ID, visa, bank and similar numbers are never extracted from documents and never filled in.
- ApplyOnce never clicks submit, save, next, payment or "send to recommender" buttons.
- Essay drafts are starting points. Rewrite them in your own words, and check each school's policy on AI-assisted writing.

## Development

```bash
npm run dev          # development build with a Chromium instance that has the extension loaded
npm run build        # production build to .output/chrome-mv3
npm run compile      # type check
npm test             # unit tests (Vitest)
npm run test:e2e     # build, then end-to-end tests in Chromium with a local mock AI server (Playwright)
npm run screenshots  # regenerate the README screenshots in docs/screenshots (run npm run build first)
```

Live API tests are skipped by default and incur a small cost:

```bash
APPLYONCE_LIVE=1 ANTHROPIC_API_KEY=... npx vitest run tests/live
APPLYONCE_LIVE=1 ANTHROPIC_BASE_URL=... ANTHROPIC_AUTH_TOKEN=... npx vitest run tests/live
```

Test data is entirely fictional. `fixtures/sample-applicant-pack.zip` is a sample applicant's documents (resume, transcript, recommendation letter, TOEFL screenshot, notes; regenerate with `node scripts/make-sample-doc.mjs`). `fixtures/captures/` holds the structure of real NUS GDA3 pages with all filled-in values removed (expand with `node scripts/expand-captures.mjs`).

### Project structure

```
entrypoints/
  background.ts      opens the side panel from the toolbar icon
  content.ts         page script, injected only on "Scan this page"
  sidepanel/         side panel UI: Fill, Profile, Tracker, Settings
src/
  scanner/           field, label and section detection
  filler/            writing values, events, highlights
  mapping/           rules, formats, option matching, mapping engine, AI fallback
  profile/           profile schema, document extraction and merging
  llm/               Anthropic, OpenAI, text-only and copy & paste providers; essay drafts
  materials.ts       document library (zip, Word, images, PDF)
  pdfText.ts         local PDF text extraction
  tracker/           application tracker
templates/           blank profile template
fixtures/            test pages and fictional sample documents
tests/               unit tests (tests/live: live API tests)
e2e/                 end-to-end tests
```

## Limitations

- Field recognition is tested on captured page structures; the pages' own scripts (dependent dropdowns, conditional questions) are simulated in tests. NTU pages have not been captured.
- Items with no basis in your documents are left for you: residency status, alumni status, language of instruction, study mode, campus, funding source, discipline checkboxes, language self-ratings.
- Searchable school-name fields need you to click a suggestion after filling.
- Document library limits: 10 MB per file, 5 MB per image, 20 MB in total. Legacy `.doc` and HEIC photos must be converted first; for Word files only the text is used.
- Claude.ai or ChatGPT subscription logins cannot be used by third-party extensions; use an API key, a gateway, or copy & paste mode.
- File-upload fields and forms inside iframes are not handled. Open a dialog before scanning it.

## Contributing

Contributions and collaborators are welcome, especially:

- **Page structures** from application systems you use. Capture the form structure with every filled-in value removed (see `fixtures/captures/` and `scripts/expand-captures.mjs`) and open a pull request with a test.
- **Rules** for fields that are recognized wrongly, with a failing test that shows the case.
- **Translations** of the interface beyond English and Chinese.

Open an issue to discuss larger changes before starting. Please never include real personal data, API keys or tokens in issues, fixtures or pull requests.

## License

[MIT](LICENSE)

## Disclaimer

ApplyOnce is an independent project and is not affiliated with or endorsed by any university, Technolution (Slate), Anthropic or OpenAI. You are responsible for checking everything before you submit an application.
