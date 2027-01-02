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
- In the call: "Jarvis, stop" (over his answer it ends the answer; else it pauses him, as "Jarvis, pause" always does), "Jarvis, resume", "Jarvis, leave". "Jarvis, strike that" takes the last
  minute out of the notes, the follow-ups and the call's log on the Studio; Meet's chat, what was
  already saved and the brain's usage log (a question he searched for) keep it.
- With someone from outside on the call (24 Dec): their questions go to a session that never gets a
  company record, so they hear general knowledge only, a repeat or recap starts at their arrival, and
  nothing is looked up. From then on the call's log keeps what happened and when, not what was said;
  no notes, no follow-up drafts.
- One rule holds both, `stale()` in `server/agent.ts`: work begun in a struck minute, or for the team
  before a guest came, ends at its next step, and nothing more of it is said, posted, logged or kept.
  Start new work through `later`, `background` or `run`, so the rule covers it.
- A screen he shares comes down at once when a guest joins or its minute is struck, even behind an answer
  still in the works, and he presses stop every five seconds until Meet has taken it down (25 Dec).
- Meet asks whoever has been alone in a call for an hour whether they're still there and ends the call
  two minutes later: he presses "stay" (`stay()`, logged as `still_there`). He leaves on his own ten
  minutes after everyone has gone, or two after the planned end (`emptyCall`). A screen he shares is a tile
  in the call too, not a person. A call nobody came to isn't counted in AP.
- Dropped out, he joins again from the start, up to three times (`rejoin`; Meet's own Rejoin button only
  leads to its join page), with his captions, chat and tile as they were. Captions that go off come back on
  within seconds (`captions_were_off`): he hears through them.
- When our records or the dashboard can't be reached he says so, never that there is nothing on it, and
  puts nothing to the Night Shift (`brain_error` in the log).

Secrets stay out of the repo, in 0600 files under `~/.config/jarvis-meet/`:
`claude-token` (from `claude setup-token` with the browser on teamwork@) and `brain-token`
(the brain's shared `LOVEIQ_MCP_TOKEN`). `staging-session`, the sha256 of staging's password, opens
staging's previews for "show me"; without it those pages don't open. Test calls (`new`), `--check` and the bench mark their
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
  sends them), and 1.6 s when it stops on a word nobody ends on ("the", "to", "How's"). A last word Meet
  completes within half a second of the turn ("payw." to "paywall") starts the question over (25 Dec).
- `server/eot.ts`: the end-of-turn model, anyreach-ai/semantic-turn-taking at `e3a3738` (Apache-2.0,
  int8 ONNX). Since 20 Dec it decides, in English calls only: words that stop for 0.1 s get a score; at
  0.9 or more the turn ends 0.2 s after the last word, at 0.15 or less it waits 1.6 s, and a word nobody
  ends on still wins (it scored Meet's mid-sentence "how many?" 0.99). Each turn's score goes to the
  call's log as `eot`, for tuning the thresholds on our own calls, without its words when they were struck,
  rehearsed, off the record or said while he was paused. A question for our records gets its
  filler ("One sec.") at once instead of after 0.45 s. It runs only on the Studio, which needs
  `npm install onnxruntime-node @huggingface/transformers` in `~/jarvis-meet` and the model's files in
  `~/.cache/jarvis-meet/eot/anyreach`. About 2 s to load, 0.1 to 0.3 s a turn.
- `server/face.ts`: its face on the camera tile, a soft purple heart with two eyes, drawn by Open Bot
  Avatar (github.com/DominikScholz/open-bot-avatar, MIT, pinned to 0.5.2; Eman's pick, 2 Jan 2027, in
  place of visi). It leans in while it listens, turns into three dots when it thinks for longer than half
  a second, stretches with its own voice, sleeps when paused, is at work while it makes a draft and
  celebrates when one is ready. Another figure is one line, `HEART`: any outline in a 100 x 100 box with
  its eyes (the project's gallery has 23). The package is installed only on the Studio (`npm i
open-bot-avatar@0.5.2 --ignore-scripts` in `~/jarvis-meet`): without it the tile keeps its orb, so
  removing that folder turns the face off; without WebGL2 the heart is flat. Its frames are drawn by the
  tile's own timer, because requestAnimationFrame stops while the Studio's screen sleeps.
- `server/ears.ts`, `scripts/jarvis-ears.ts`: his own ears (2 Jan 2027). Meet's captions spell his name a
  new way almost every call, so a question to him could go unanswered. The page sends every sound Meet
  plays to a child process, which cuts it into sentences and reads them with Whisper large-v3-turbo; a
  line with his name that the captions don't have is a `second_opinion` in the log. `--ears silent` (the
  default) only counts them, `--ears on` answers them, `--ears off` leaves them out. **No sound is stored
  and none leaves the Mac:** it is in memory only, and the child runs in macOS's sandbox without network
  and without the right to write files. The tile's "no audio" rests on this, so keep it that way.
  On 210 test clips (2 Jan): the name in 78 of 78 English, 12 of 12 German and 15 of 15 Bosnian ones, and
  in none of the 73 without it; the text is there about a second after the last word. Installed only on
  the Studio, in `~/jarvis-meet/ears`: `npm i transcribe-cpp@0.6.0 --ignore-scripts` and the model file
  `turbo-q8.gguf` (handy-computer/whisper-large-v3-turbo-gguf, Q8_0, sha256 257aa7ec…0220, both MIT).
  Without them he listens through the captions alone. The nightly test can't try them: Meet plays no
  sound from a second device on the same account.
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
- `server/watches.ts`, "tell me when…" (2 Jan 2027): "Jarvis, tell me when paid conversion falls below 3%" sets an
  alarm on a dashboard figure: sales, revenue, visitors, finished surveys, ad spend, cost per buyer or paid
  conversion (sales per finished survey). He says what the figure means, where it is and what he'll check,
  and saves it on the same person's yes; "what are you watching?" lists them, "stop watching the conversion"
  ends one. Never with guests. A pattern (`WATCH_ASK`) picks the requests, the fast model reads them
  (`alarmPrompt`), and code checks every field.
  - The runner looks once an hour, never at :41 to :46 (the hourly imports), with one `get_business_numbers`
    call a span. An alarm goes off once. What went off is saved before anyone is told.
  - "7 days" and "30 days" are whole days up to yesterday, as the dashboard's. A count "below" something, and ad
    spend, go by whole days: a day so far is low every morning. His day begins at 08:00 in Berlin: until then
    he looks at the day before, so the last hour of a day or month counts and no phone buzzes for it at night.
  - Paid conversion and cost per buyer need 20 finished surveys in the span.
  - The message goes to their phone through the Bark app. Without a key, or after three failed hours, he says
    it in their next call, right after his hello.
  - Two 0600 files in `~/.config/jarvis-meet/`: `watches.json` (the alarms, with when and with which figures
    each went off) and `bark.json` (`{"Ana Test": "<key>"}`, the name as Meet shows it, or the first name). The
    `paused` file stops the looks too.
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
  The nightly one also records what he sends and what the second device hears (`server/listen.ts`), and
  fails when words got lost on the way; `selftest-heard.webm` is what people hear.
  On Sundays at 05:00 `--suite chaos` takes his records, his voice, the captions and the call itself
  away in turn, and he must get over each (`scripts/jarvis-meet-chaos.mjs`, loaded into that call only).
- Write-back (`--write-back`, on for calls without guests): "Jarvis, add a task for …" goes to the
  team's Board backlog, by id (two Notion databases are called "Board"), and the chat says so only
  when Notion took it. After a recap, Jarvis lists the call's to-dos and decisions in the chat and
  adds them after a yes from anyone.
- An analyst in every call (20 Dec): a question about one of the chart's numbers ("how many reports did we
  sell last week?") gets that chart on Jarvis's own tile for 20 s, with no screen share, and the answer
  adds the main reason the number moved when the records show one. The chart covers the period asked
  about, up to 180 days; "last week" is Monday to Sunday, as on the KPI board, and "the past week" the
  last seven days (`period.ts`).
- A tour for one person (24 Dec): "Jarvis, give me the tour" (or `--tour "<full name>"` on a call started for
  it, picked while it joins). The stronger model picks three questions for that person's own job and looks
  up each answer; Jarvis reads one out, they ask it and get the real answer, and 8 s of quiet later comes
  the next. "Next" and "stop the tour" need no name. It ends with "which one would you use this week?"
  (what they say goes to the call's log as `tour_end`) and the lines in the chat. Nothing unasked meanwhile; never with guests.
- Repeat topics (24 Dec): after every ten minutes of talk, six times a call at most, he compares what
  the room is weighing with what the notes of earlier LoveIQ Syncs list under "Needs further discussion"
  (60 days; never a one-to-one's, whose open points are not the room's business). Left open in two or
  more, with no decision on record since, he says so once and asks to settle it (`open_before` in the log).
- Next test (24 Dec): after "Jarvis, weekly review" he names one experiment to run next, from the drop-off
  numbers and the experiments on record. He looks the idea up first and says nothing when it's live,
  planned or decided against (`next_test` in the log).
- A month on (24 Dec): three minutes into a planned call of three people or more, he looks at the decisions taken 30
  days ago (on a Monday the days before the weekend too; only about the product, never people, pay or contracts), picks one whose effect the numbers show, and says the number
  before and since: "Keep it, change it or undo it?" What the room answers is noted as a decision (`month_on`).
- Only tested versions (24 Dec, `server/versions.ts`): code that passes the nightly full test is kept in
  `~/.local/share/jarvis-meet/last-good/`. A newer version that fails is tested once more at once; if the same check
  fails again, the kept code goes back, the runner restarts and AP's note says "back to <commit>". It goes by the
  VERSION file, so write that with every copy to the Studio.
- Asks who knows (24 Dec): when neither the first answer nor the deeper look finds it, he asks the colleague the
  people list points to, in the next pause when they're here, else in the next call with them (`questions.jsonl` in the
  log folder; only a LoveIQ Sync's wait, as the whole team heard them). What they say goes into the chat ("Noted: …") and under "Answers
  our records didn't have" in the notes, so the brain has it an hour later. Never about pay, contracts or health
  (`PERSONAL` in `server/prompts.ts`, in the calls' three languages), and never with a guest.
- Back then (24 Dec): "what did we believe about pricing on 1 October, and what changed our mind?" goes to the
  stronger model, which searches by date: up to that day for the belief, from it on for what changed it.
- Show me (24 Dec): "Jarvis, show me the paywall on a phone" puts the page itself on his screen, as a
  visitor meets it right now: three phone screens side by side, or one from a computer
  (`server/site-page.ts`). What only exists inside a reader's report comes from staging's previews. The
  look writes nothing: a signed-out browser, marked as one of our probes, that fetches only the files the
  page is drawn from. Never with guests.
- Sent in someone's place (24 Dec): whoever can't come answers the calendar invite with "No" and a note that starts
  "Jarvis:" ("Jarvis: I'm for option B"). The runner hands it over (`--away`), and he says it once, in their words,
  in the first pause after a minute and a half, unless they came after all or a guest is there. Asked "what would
  Mark say?", for anyone who isn't on the call, he answers as a guess from the records, with its date, and never
  agrees or decides in their name. The notes end with a line for each person who sent him.
- Practice room (24 Dec): "Jarvis, be a journalist" (or an investor, or an unhappy reader) asks whoever said it
  five questions, one at a time like a standup, then says which three answers were weakest and why; a
  better one for each goes to the chat. What they say to him meanwhile is an answer, unless it's a command;
  "next" and "stop the practice" need no name. The rehearsal stays out of the notes, follow-ups and word
  counts, like a pause. Never with guests.
- Sale bell (24 Dec): `meet_bot_switch` also tells a call how many paid sales came in since it began. At
  one more his tile smiles and shows a card, without a word; never with a guest there or in a pause.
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
  them. Never for a test call, with a guest seen at any point (he looks every 5 s and as he leaves; a failed
  check counts as a guest, and what came after his last look stays out), or after "Jarvis, off the record"; the intro chat says so. What was said while it was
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
while the question is still being said. Since 27 Dec 2026 it starts once the question looks whole: a
question mark, no voice any more, or words that stand still for 0.45 s. A search for every new word was
about 11 a question, and the brain takes 120 calls a minute.

19 Dec 2026, live self-test on the Studio (`turnGapMs` in each answer's log): from the end of
the captions to the first sound, 0.92 s for a data question (a filler first), 1.31 s for small talk
and 1.40 s for a follow-up. Meet's captions trail the voice by more, not measured.

## Where it runs

On the Mac Studio (same quality as a cloud server, no extra cost), as the background service
`org.loveiq.jarvis-meet`. Every minute it reads the bot's calendar and joins the meetings the
bot is invited to, from a minute before the start, but only meetings set up by the people or
domains (`@loveiq.org`) in `~/.config/jarvis-meet/runner.json`. A line `jarvis: off` or `jarvis: quiet` in the invite
changes that. `npx tsx scripts/jarvis-meet.ts --check` tests the voice, the brain, Claude and
the Google sign-in without a call. Off switch: create `~/.config/jarvis-meet/paused`.

## In AP

AP-Analytics › Meet bot (`/admin/ap/meet-bot`) shows the calls it joined, how many questions it
answered, how fast it started answering, its remarks and how they were taken. At the end of each
call the bot sends those counts through the brain's `record_meet_call` tool (table
`meet_bot_call`, counts and timings only). The page's switch is the system flag `meet_bot`: the
runner asks `meet_bot_switch` before each call and joins nothing while it is off. A call asks it
too, every 10 seconds, with the time it began: once the switch is off, or "Leave now" was tapped
(a PATCH without `enabled`, which moves only the flag's `updated_at`), he leaves every call he is in,
files the notes and doesn't come back to that meeting.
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
