# features/meet

Jarvis in Google Meet calls. A bot joins the call, listens through Meet's own captions,
answers out loud when someone says "Jarvis", and in correct mode points out a misstated
fact with a quote from the brain. Claude runs on the Team plan (the teamwork@ seat), not
the API.

## Run it

```bash
npx tsx scripts/jarvis-meet.ts https://meet.google.com/abc-defg-hij --mode answer
```

- `--mode`: `answer` (speaks when named), `correct` (also says corrections), `suggest`
  (corrections in the chat), `quiet` (chat only). Change it in the call: "Jarvis, correct mode".
- `--name` (default "Jarvis (AI)"), `--voice` (ElevenLabs voice id, default Sarah, an American female voice),
  `--no-voice`, `--headless`, `--model` (default `haiku`).
- Test speaker: `--name "Test Speaker" --say "Jarvis, how many reports did we sell?|Thanks"`
  joins as a second bot and says the lines, to test without people.
- In the call: "Jarvis, stop", "Jarvis, resume", "Jarvis, leave".

Secrets stay out of the repo, in 0600 files under `~/.config/jarvis-meet/`:
`claude-token` (from `claude setup-token` with the browser on teamwork@) and `brain-token`
(the brain's shared `LOVEIQ_MCP_TOKEN`). Test calls (`new`), `--check` and the bench mark their
brain calls `battery`, so their questions stay out of the brain's usage report. The ElevenLabs
key comes from `ELEVENLABS_API_KEY` or the macOS keychain item `elevenlabs-mcp`. Each call writes
a JSON-lines log to `~/.local/share/jarvis-meet/`.

## What belongs here

- `server/meet-page.ts`, `server/page-script.ts`: Chrome through Playwright with fake media
  devices and its own profile. Captions come in through the page script; speech goes out
  through a WebAudio microphone. Google has no API for a participant that speaks (the Meet
  Media API was receive-only and shuts on 15 Jan 2027).
- `server/transcript.ts`: caption snapshots become finished turns (Meet rewrites and scrolls). Meet
  fixes a sentence's last words only when its speaker talks again, often 20 s later: a rewritten last
  word, or a lowercase ending of a sentence already said, is not new speech (19 Dec). A turn waits
  while the call's audio says someone is still talking (`__jm.voice()`, WebRTC levels, when Meet
  sends them), and 1.6 s when it stops on a word nobody ends on ("the", "to", "How's").
- `server/eot.ts`: the end-of-turn model, anyreach-ai/semantic-turn-taking at `e3a3738` (Apache-2.0,
  int8 ONNX). Since 20 Dec it decides, in English calls only: words that stop for 0.1 s get a score; at
  0.9 or more the turn ends 0.2 s after the last word, at 0.15 or less it waits 1.6 s, and a word nobody
  ends on still wins (it scored Meet's mid-sentence "how many?" 0.99). Each turn's score goes to the
  call's log as `eot`, for tuning the thresholds on our own calls. A question for our records gets its
  filler ("One sec.") at once instead of after 0.45 s. It runs only on the Studio, which needs
  `npm install onnxruntime-node @huggingface/transformers` in `~/jarvis-meet` and the model's files in
  `~/.cache/jarvis-meet/eot/anyreach`. About 2 s to load, 0.1 to 0.3 s a turn.
- `server/face.ts`: its face on the camera tile, a visi figure (github.com/joshkim456/visi, MIT, pinned
  to 0.2.0). It listens, tilts its head while it thinks, moves with its own voice while it speaks, is
  delighted to greet someone, warm at a thanks and unsure when it doesn't know, and nods along to a
  longer point now and then. Only visi's renderer is used, not its React component. visi is installed
  only on the Studio (`npm i visi-react@0.2.0 --ignore-scripts` in `~/jarvis-meet`): without it, or
  without WebGL, the tile keeps its orb, so removing that folder turns the face off. Its frames are
  drawn by the tile's own timer, because requestAnimationFrame stops while the Studio's screen sleeps.
- `server/language.ts`: English, German and Bosnian (20 Dec). Meet's live captions follow one language at
  a time, chosen per viewer: "Jarvis, German" (spoken or typed; "auf Deutsch", "na bosanskom", "back to
  English" too) switches Jarvis's own captions, and a meeting titled "[DE]", "(BS)" or "auf Deutsch" starts
  in that language. Every other call is set to English as it starts, because Meet keeps the last choice
  for the account. Meet has no Bosnian or Croatian captions, so Bosnian goes through "Serbian (beta)", whose
  Cyrillic is read back in Latin letters. Answers, fillers and the voice (ElevenLabs `language_code`, "hr"
  for Bosnian) follow the call's language. Meet's speech translation could detect languages by itself, but
  needs the organiser's plan, each speaker's consent and stops after 90 minutes. Sources:
  `research_notes/Jarvis multilingual hearing` (Eman's machine).
- **Batch of 20 Dec afternoon:** "Jarvis, park that" (or "park the …") keeps a topic for later: listed at the end and in the notes. "Jarvis, what did I miss?" posts what was said before the asker joined (never with a guest). "Note that as a decision" and "make that a task for …" now ask first and save only on the same person's yes, and never with someone from outside on the call. Its tile shows "Off the record" while it takes no notes, the dashboard and period under a number answer, the agenda when it's suggested and what isn't covered at 5 minutes left. The recap at the end is followed by its first two lines out loud.
- **A wrong record in the brain:** put its id (`decision/…`, `drive/doc:…`) on a line of `~/.config/jarvis-meet/ignored-records` and Jarvis leaves it out from the next call on, until someone removes the record itself.
- **Claude seats:** every `~/.config/jarvis-meet/claude-token.*` file is another seat. A session whose seat is used up asks the same question again on the next one.
- **A lost sign-in:** when Meet asks for a name, the bot's Google sign-in is gone: it stops and AP alerts ("its Google sign-in is gone"). After every passing self-test the profile is copied to `chrome-profile.backup`. To restore: stop `org.loveiq.jarvis-meet`, then `rm -rf ~/.config/jarvis-meet/chrome-profile && cp -R ~/.config/jarvis-meet/chrome-profile.backup ~/.config/jarvis-meet/chrome-profile`, and run the quick self-test from its LaunchAgent (never Chrome over SSH: the keychain isn't there).
- `server/addressing.ts`: is the bot being spoken to, and is it a command.
- `server/policy.ts`: when a correction may be said: two turns for the group to fix it,
  2 s of silence, 3 minutes between interruptions, at most 5 a call; stop after 0.5 s of
  talk-over (rules from the Jarvis paper, arXiv 2610.07506).
- `server/brain.ts`: the brain client, searching the same sources as the team's Jarvis.
- `server/claude.ts`: one live `claude -p` stream-json session per call.
- `server/tts.ts`: ElevenLabs Flash, PCM stream; each clip is deleted from the history.
- `server/agent.ts`: wires it together. `server/prompts.ts`: everything it says or asks.
- `server/speakable.ts`: prices, percents, dates and our own words the way the voice says them.
- `server/calendar.ts`: reads the bot's Google Calendar feed, repeating meetings included.
- `server/runner.ts`: which of those meetings to join now; `scripts/jarvis-meet-runner.ts`
  runs it every minute.
- `server/occasions.ts`: a birthday or work-anniversary wish in someone's hello, from a private
  file on the Studio (`~/.config/jarvis-meet/people.json`: name, birthday as MM-DD, first working
  day), never this public repository. Never an age; never with guests.
- `scripts/jarvis-meet-selftest.ts`: the daily test call (07:00 on the Studio) and the nightly full one
  (03:30): small talk, a shared page, a draft on screen, the weather, a question typed in the chat,
  and talking over Jarvis, which must stop. Its speaker is the bot's own account on a second device,
  called Sam (`--own-account-as`), with faint room noise: with a digitally silent mic, Meet left out a
  sentence's last word until more sound came. Each result goes to `selftest-history.jsonl`; the
  runner shows a failure in AP, and a failed daily test as "stuck" for two hours (one #ops alert).
- Write-back (`--write-back`, on for calls without guests): "Jarvis, add a task for …" goes to the
  team's Board backlog, by id (two Notion databases are called "Board"), and the chat says so only
  when Notion took it. After a recap, Jarvis lists the call's to-dos and decisions in the chat and
  adds them after a yes from anyone.
- An analyst in every call (20 Dec): a question about one of the chart's numbers ("how many reports did we
  sell last week?") gets that chart on Jarvis's own tile for 20 s, with no screen share, and the answer
  adds the main reason the number moved when the records show one. The chart covers the period asked
  about, up to 180 days; "last week" is Monday to Sunday, as on the KPI board, and "the past week" the
  last seven days (`period.ts`).
- Decisions tied to results (20 Dec): "did the price change work?", "since we switched…" go to the stronger
  model with the decision log, which finds when it was decided and compares the number it was meant to
  move before and after, saying it is a comparison, not proof.
- From idea to experiment (20 Dec): at the end-of-call offer, tests the meeting wants to run are listed as
  specs (hypothesis, change, deciding metric, AP axis, days) and, after a yes, written to Notion's Test
  Repository as "Planned", with how AP will read them; registering one (record_experiment) stays a
  person's call.
- Chairing (20 Dec), in the chat only: when 5 minutes are left it names the agenda items not covered yet,
  and a decision the meeting just made gets one "Decision noted" line (a cue such as "let's go with",
  "agreed" or "dogovoreno" asks the fast model, at most every 45 s; never with guests).
- Its own notes (20 Dec, with write-back): after a team call Jarvis files topics, decisions, to-dos,
  open questions and numbers below "Jarvis call notes" in Notion (Core Links), where the brain indexes
  them. Never for a test call, with a guest seen at any point (checked every 10 s, a failed check counts
  as a guest), or after "Jarvis, off the record"; the intro chat says so. What was said while it was
  paused stays out, and so does anything personal or sensitive.
- `scripts/jarvis-work.ts` (`--work`, on when `runner.json` has `"work": true`, never with guests): "Jarvis,
  fix the typo on the landing page" gets "Shall I open a pull request?", and after a yes Claude Code
  makes the change in its own clone (`~/jarvis-work/loveiq`) with file tools only, no shell and no
  network. The branch is pushed and a draft pull request opened only with `"workPush": true` and a
  working `gh` login for Jarvis's own GitHub account; until then it stays on the Studio.

## Measured

15 Dec 2026, a replay with the real brain, Claude (Haiku 5.5, teamwork@) and ElevenLabs:
the first sound came 2.7 to 4.3 s after the question's last word. Claude's first words came
after about 0.5 s and the voice after 0.2 to 0.3 s. The brain search (1.5 to 3 s) starts
while the question is still being said.

19 Dec 2026, live self-test on the Studio (`turnGapMs` in each answer's log): from the end of
the captions to the first sound, 0.92 s for a data question (a filler first), 1.31 s for small talk
and 1.40 s for a follow-up. Meet's captions trail the voice by more, not measured.

## Where it runs

On the Mac Studio (same quality as a cloud server, no extra cost), as the background service
`org.loveiq.jarvis-meet`. Every minute it reads the bot's calendar and joins the meetings the
bot is invited to, from a minute before the start, but only meetings set up by the people in
`~/.config/jarvis-meet/runner.json`. A line `jarvis: off` or `jarvis: quiet` in the invite
changes that. `npx tsx scripts/jarvis-meet.ts --check` tests the voice, the brain, Claude and
the Google sign-in without a call. Off switch: create `~/.config/jarvis-meet/paused`.

## In AP

AP-Analytics › Meet bot (`/admin/ap/meet-bot`) shows the calls it joined, how many questions it
answered, how fast it started answering, its remarks and how they were taken. At the end of each
call the bot sends those counts through the brain's `record_meet_call` tool (table
`meet_bot_call`, counts and timings only). The page's switch is the system flag `meet_bot`: the
runner asks `meet_bot_switch` before each call and joins nothing while it is off.
What it is doing right now goes to `report_meet_status` (table `meet_bot_status`, one row): the runner
says idle or paused every 5 minutes, a call says joining, then in a call every 2 minutes, or stuck
(not let in, no captions, three crashes), which alerts #prod-alerts once. AP's "Right now" tile
reads it, and shows "No signal" when the reports stop.

## Not done yet

- A live test in a real call.
- Reading typed questions from the chat is built but unconfirmed: it depends on how Meet
  marks chat messages, which only a live call shows.
- An eval set from real meeting notes (the nightly bench uses typical questions).

## Rules

- Internal calls only until the legal basics are in place: a notice in the invite, the
  spoken intro, Google's consent setting, a DPIA.
- The Claude child process gets only the basic shell variables (path, home, user, language)
  and the token. Never pass it other secrets.
