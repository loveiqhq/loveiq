/**
 * Coach studio (AP › AI coach › Coach studio; board 09 "Coach config · Mira (admin)", Marcus and
 * Sanjin): the shape of one coach's settings, as the studio edits them and Mira reads them. One
 * version is one row of mira_coach_config (migration 20261201090000). Shared by the server
 * (server/coach-config.ts, the studio routes) and the studio's screen, so it imports nothing
 * server-only. Every text has a ceiling, so a saved version stays well under a megabyte.
 */
import { z } from "zod";

/** The models the studio offers (board 09, "Model"). The first is the default. */
export const MODEL_CHOICES = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Recommended" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Most capable, slower and dearer" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Fastest and cheapest" },
] as const;
export type ModelId = (typeof MODEL_CHOICES)[number]["id"];
const MODEL_IDS = MODEL_CHOICES.map((m) => m.id) as [ModelId, ...ModelId[]];

/** Board 09's areas for a coach. */
export const AREAS = [
  { id: "body", label: "Body & self-image" },
  { id: "desire", label: "Desire & libido" },
  { id: "talk", label: "Communication" },
] as const;
export type AreaId = (typeof AREAS)[number]["id"];

export const STYLE_KEYS = ["guidance", "challenge", "depth", "practical", "tone"] as const;
export const NUDGE_TYPE_IDS = [
  "agreement",
  "progress",
  "heard_of",
  "root_cause",
  "share",
  "celebrate",
] as const;

const line = (max: number) => z.string().trim().max(max);
const filled = (max: number) => z.string().trim().min(1).max(max);

export const SectionSchema = z.object({
  heading: filled(120),
  body: z.string().max(20000),
  /** Written from other settings, not edited as text: "examples" from Example conversations. */
  generated: z.literal("examples").optional(),
});

export const QuestionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
    question: filled(400),
    answerType: z.enum(["single", "multi", "likert", "open", "slots"]),
    options: z.array(filled(120)).max(20).optional(),
    instruction: line(400).optional(),
    required: z.boolean().optional(),
  })
  .passthrough();

export const SourceSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/),
  title: filled(400),
  authors: line(400),
  year: z.number().int().min(1800).max(2100),
  citation: line(800),
  link: z
    .string()
    .regex(/^https?:\/\/\S+$/)
    .max(500)
    .nullable(),
  labels: z.object({
    type: line(80),
    evidence: line(60),
    priority: line(40),
    copyright: line(60),
    usedFor: z.array(filled(60)).max(10),
    tags: z.array(filled(60)).max(20),
    studiedIn: line(160),
  }),
  quoteAllowed: z.boolean(),
  basis: line(60),
  card: filled(8000),
  active: z.boolean(),
});

export const ExampleSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: filled(120),
  /** Board 09's "Situation" column. */
  tag: line(80),
  kind: z.enum(["positive", "negative"]),
  source: line(80),
  active: z.boolean(),
  /** How Mira reads it: "<lead>: <instruction> <rationale>", or "Never do this: <lead>. …". */
  lead: filled(300),
  instruction: filled(600),
  rationale: line(600),
  transcript: z.string().max(20000).optional(),
});

export const NudgeTypeSchema = z.object({
  id: z.enum(NUDGE_TYPE_IDS),
  title: filled(80),
  when: line(200),
  goal: line(200),
  teaser: filled(120),
  button: filled(60),
  example: line(600),
  on: z.boolean(),
});

const StyleScaleSchema = z.object({
  key: z.enum(STYLE_KEYS),
  label: filled(60),
  left: filled(60),
  right: filled(60),
  leftInstruction: filled(400),
  rightInstruction: filled(400),
});

export const CoachConfigSchema = z.object({
  schema: z.literal(1),
  identity: z.object({
    name: filled(40),
    challenge: filled(80),
    area: z.enum(["body", "desire", "talk"]),
    promise: line(200),
    character: line(2000),
    starterChips: z.array(filled(80)).max(12),
    openingMessage: line(1500),
    intakeInvitation: filled(1500),
    intakeReplyButtons: z.tuple([filled(40), filled(40)]),
    languages: z.array(z.enum(["en", "de"])).min(1),
    disclaimer: filled(1000),
  }),
  model: z.object({
    main: z.enum(MODEL_IDS),
    fallback: z.enum(MODEL_IDS),
    creativity: z.enum(["low", "balanced", "high"]),
    longestReply: z.union([z.literal(150), z.literal(250), z.literal(400)]),
    /** Anthropic's own API runs in the US and the EU; EU only needs another provider (open). */
    dataRegion: z.literal("eu-us"),
  }),
  instructions: z.object({
    title: filled(200),
    sections: z.array(SectionSchema).min(1).max(40),
  }),
  questions: z.array(QuestionSchema).max(40),
  sources: z.array(SourceSchema).max(300),
  nudges: z.object({
    enabled: z.boolean(),
    instructions: line(4000),
    senderName: filled(60),
    preheader: line(150),
    /** Added after each type's subject; empty keeps subjects neutral (lock screens, 20 Nov 2026). */
    subjectSuffix: line(80),
    types: z.array(NudgeTypeSchema).length(NUDGE_TYPE_IDS.length),
  }),
  safety: z.object({
    do: z.array(filled(400)).max(30),
    dont: z.array(filled(400)).max(30),
    rules: z
      .array(
        z.object({
          topic: filled(200),
          kind: z.enum(["stop", "refer", "continue", "handover"]),
          action: filled(400),
        })
      )
      .max(30),
  }),
  legal: z.array(z.object({ area: filled(80), do: line(500), dont: line(500) })).max(30),
  style: z.object({
    scales: z.array(StyleScaleSchema).length(STYLE_KEYS.length),
    defaults: z.object({
      guidance: z.number().int().min(1).max(5),
      challenge: z.number().int().min(1).max(5),
      depth: z.number().int().min(1).max(5),
      practical: z.number().int().min(1).max(5),
      tone: z.number().int().min(1).max(5),
    }),
    memory: z.object({ rememberChats: z.boolean(), useResults: z.boolean() }),
  }),
  examples: z.array(ExampleSchema).max(100),
});

export type CoachConfig = z.infer<typeof CoachConfigSchema>;
export type CoachSource = z.infer<typeof SourceSchema>;
export type CoachExample = z.infer<typeof ExampleSchema>;
export type CoachQuestion = z.infer<typeof QuestionSchema>;
