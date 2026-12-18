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
(the brain's shared `LOVEIQ_MCP_TOKEN`). The ElevenLabs key comes from
`ELEVENLABS_API_KEY` or the macOS keychain item `elevenlabs-mcp`. Each call writes a
JSON-lines log to `~/.local/share/jarvis-meet/`.

## What belongs here

- `server/meet-page.ts`, `server/page-script.ts`: Chrome through Playwright with fake media
  devices and its own profile. Captions come in through the page script; speech goes out
  through a WebAudio microphone. Google has no API for a participant that speaks (the Meet
  Media API was receive-only and shuts on 15 Jan 2027).
- `server/transcript.ts`: caption snapshots become finished turns (Meet rewrites and scrolls).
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
- `server/lipsync.ts`, `server/avatar-page.ts`: her face (below).

## Measured

15 Dec 2026, a replay with the real brain, Claude (Haiku 5.5, teamwork@) and ElevenLabs:
the first sound came 2.7 to 4.3 s after the question's last word. Claude's first words came
after about 0.5 s and the voice after 0.2 to 0.3 s. The brain search (1.5 to 3 s) starts
while the question is still being said.

## Her face

Jarvis's camera shows a woman who listens, nods, smiles, looks away while she thinks and talks
with her lips in time (Eman, 18 Dec). She is synthetic: one portrait made with Z-Image-Turbo,
animated by Ampixa talkinghead (both Apache-2.0).

The Studio's M1 Max can't draw a talking face live: Ampixa took 405 ms a frame and MuseTalk on
MLX managed 9.6 frames a second, where live video needs 25. So `scripts/jarvis-avatar/avatar.py`
draws everything ahead of time, and during a call the page only shows pictures:

- **While she talks:** `server/lipsync.ts` matches every 40 ms of her speech to the moment that
  sounds most alike in a 79-second recording of her face saying a passage in the same ElevenLabs
  voice. It keeps that recording playing frame after frame and jumps only to frames that look like
  the one that would have come next. `server/avatar-page.ts` lays those frames' face over her
  picture on the audio's own clock.
- **While she listens:** short clips, each from and back to her rest pose: idle drift and blinks,
  a nod every 6 to 12 seconds of someone else's talk, a smile at laughter, a look away while she
  thinks.
- **Labelled as AI the whole call:** an "AI" badge top right and "Jarvis · AI assistant" along the
  bottom. The EU AI Act (Art. 50, applying since 2 Aug 2026) treats a realistic synthetic person
  as a deep fake that needs a visible label, and Google's terms ban passing AI content off as
  human-made.

On the Studio, `~/jarvis-avatar` holds the renders and `~/jarvis-meet/avatar/` what the bot shows
(101 MB); without that folder the camera is the drawn orb. A new face: `avatar.py library`,
`clips`, then `pack` (about 20 minutes), and copy `dist/` to `~/jarvis-meet/avatar/`.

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
