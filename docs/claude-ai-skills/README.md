# LoveIQ skills for claude.ai

Five skills that teach Claude in claude.ai how LoveIQ does five jobs, using Jarvis (the
loveiq-brain connector). They are the non-engineer half of the Jarvis pack; the Claude
Code half is `.claude/skills/` in this repo.

| Skill                   | For                                                             |
| ----------------------- | --------------------------------------------------------------- |
| `loveiq-copy-gate`      | Checking and fixing copy against the house rules                |
| `loveiq-chapter-writer` | Drafting a report chapter for one archetype, the house way      |
| `loveiq-numbers`        | KPI, funnel, revenue and cost questions, with period and source |
| `loveiq-research`       | What the published research says, with every source named       |
| `loveiq-voice`          | The house voice for everything written, for the team and users  |

`PROJECT_INSTRUCTIONS.md` is the text for the claude.ai Project "LoveIQ", which exists since
2026-10-05 and is shared with the whole organization. After changing the file, paste its new
text into the project's instructions.

All five are in the organization library, installed by default for everyone: the first four
since 2026-10-05, `loveiq-voice` since 2026-11-23. Its rules come from the Notion page
"Editorial voice: everything we write"; change a rule there first, then here.

## Third-party skills, and the Claude Code half

Fifteen skills from outside LoveIQ go in the organization library too: `security-audit`
(Cloudflare), `impeccable`, ten `taste-skill` design skills, `awesome-design-md`, `img2threejs`
and `playwright-cli`. So do the Claude Code skills in `.claude/skills/` (`copy-gate`,
`report-chapter`, `jarvis-brief`, `assessment-factory`, `integration-nextjs-app-router` and
`building-pages-for-search`), so
that everyone has them outside this repo as well. The copy of record for all of them is
`.claude/skills/`; `.claude/skills/THIRD_PARTY.md` lists each upstream, its pinned commit, what
the audit found and the update steps. `npm run skills:pack` does not build them. Zip the folder
itself instead, after moving the front matter keys claude.ai refuses, as that file describes.

## Install one

1. Build the zips: `npm run skills:pack`. It checks each skill (only the front matter
   keys claude.ai accepts, a valid name, a description it will not cut) and writes
   `dist/claude-ai-skills/<name>.zip`.
2. For everyone (an organization admin): claude.ai → **Organization settings → Plugins &
   skills → Add → Upload a skill**, and choose the zip. A skill uploaded there is installed by
   default for every member, and Claude Code sessions see it too. A name that already exists
   asks "Upload and replace": that saves a new version, and earlier versions stay in its
   history. For yourself only: **Customize → Skills → Add → Upload skill**.
3. In a chat, turn on the **loveiq-brain** connector. The skills call its tools, and do
   nothing useful without it.

## Change one

Edit its `SKILL.md` here, run `npm test` (a test checks that every Jarvis tool a skill
names exists), then `npm run skills:pack` to rebuild the zips, and upload the new one.
The zip is not rebuilt by anything else, and claude.ai keeps the old version until you do.
