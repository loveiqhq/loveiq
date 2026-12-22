# features/novutalent

**Purpose:** phase 2 of the "Start a search" brief form on novutalent.com/start (novutalent is
Applied Psychometrics' recruiting brand; the site is its own repository, `loveiqhq/novutalent-website`).
Everything here is off until `NOVUTALENT_LLM_KEY` is set.

**What it does:**

1. **Job description upload.** Step 2 of the form shows "Have a job description? Upload it." only
   while `GET /api/novutalent/jd` answers `{"enabled":true}`. `POST` takes one PDF or .docx of at
   most 5 MB (novutalent.com's exact Origin, 5 a minute per IP). A .docx is unpacked and checked
   in the route first, so `mammoth` never inflates anything; a worker thread then reads the text with
   `unpdf` or `mammoth` (30 pages, 50,000 characters, 5 s, 256 MB of memory growth; one read per
   visitor, two in all), and `jdAnswers` (`server/ai.ts`) has Claude fill in the form's fields: roles from
   the form's list, seniority, hours, mode, start date, at most 5 must-haves and 20 tools, years of
   experience. The answer is checked with Zod; the page fills in only empty answers and asks the
   client to check each one. The file and its text are never stored or logged.
2. **AI flags.** `app/api/novutalent/brief` asks `briefFlags` for at most three flags on each brief
   (a budget low for the seniority, a tight start date) and shows them in the team's email. Only
   the answers go to Claude, never the contact or the answers that name people. Everything Claude
   reads, a job description too, has its email addresses and phone numbers masked (`redact`), and
   a brief also the client's own details wherever an answer repeats them. Each visitor (IP) gets
   at most 20 model calls a day (`novutalent-ai-ip-day`), checked first, and all visitors
   together 200 a UTC day (`novutalent-ai-day`); past either, both jobs answer as on a model
   failure. A brief Google's reCAPTCHA couldn't check (its circuit open) gets no flags and no PDF,
   and its email says it wasn't checked.
3. **Profile brief PDF.** `server/profile-pdf.ts` draws Mark's three-page ProfileBriefPDF with
   `pdf-lib` and the brief email attaches it, for the team to check and send to the client.

A model or PDF failure never blocks a brief: the email goes without flags or without the PDF.

**Keep in step with the site:** `ROLES` and the other choices in `server/ai.ts` mirror the form's
buttons and dropdowns in the site's `public/start.html`, and `profile-pdf.ts` reads the answers by
the form's question labels. The PDF shows the direct hire price only while the way-of-working
button's value is exactly "Full-time hire". Change both together. The privacy page's section 7
names Anthropic.

**Tests:** `__tests__/api/novutalent-jd.test.ts`, `__tests__/api/novutalent-brief.test.ts`,
`__tests__/api/novutalent-profile-pdf.test.ts` (the PDF keeps every answer on its pages, and
prices a full-time hire as a direct hire).

**Does NOT belong:** the brief email itself (`app/api/novutalent/brief/route.ts`) and the site's
pages.
