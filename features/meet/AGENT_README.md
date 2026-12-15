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
- `--name` (default "Jarvis (AI)"), `--voice` (ElevenLabs voice id, default Daniel),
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

## Measured

15 Dec 2026, a replay with the real brain, Claude (Haiku 5.5, teamwork@) and ElevenLabs:
the first sound came 2.7 to 4.3 s after the question's last word. Claude's first words came
after about 0.5 s and the voice after 0.2 to 0.3 s. The brain search (1.5 to 3 s) starts
while the question is still being said.

## Not done yet

- A live test in a real call: it needs the bot's own Workspace account, or someone to let
  the guest bot in.
- The bot's Google account, hosting on AWS, joining from the calendar, a pre-call brief,
  typed questions from the chat, its KPI in AP, and an eval set from real meeting notes.

## Rules

- Internal calls only until the legal basics are in place: a notice in the invite, the
  spoken intro, Google's consent setting, a DPIA.
- The Claude child process gets only the basic shell variables (path, home, user, language)
  and the token. Never pass it other secrets.
