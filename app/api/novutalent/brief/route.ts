/**
 * A client's brief from novutalent.com/start, the "Start a search" form: one email to the novutalent
 * team (hr@novutalent.com, a Google Group in novutalent's own Workspace) with every answer, and the
 * client as Reply-To, so a reply goes straight to them.
 *
 * Strict gates:
 *   - Only novutalent.com may post it: its exact Origin, as /api/consent takes the sister site's
 *     cookie answers. The page sends text/plain, so the browser needs no preflight. Anything else
 *     gets 403.
 *   - IP rate-limited at 5 a minute.
 *   - Zod, strict: the contact fields and at most 120 answers, every string capped.
 *   - A filled honeypot (hp) or one of our probes is answered 204 and sends nothing.
 *   - Google's reCAPTCHA (shared/http/recaptcha.ts, the contact form's key): the page sends the
 *     widget's token as captcha, checked last, after the cheap gates and before any email or model
 *     call. Missing or failed, 400 "Captcha failed. Please try again.", which tells the page to ask
 *     for a new tick. While Google can't be reached (this route's own circuit is open) the brief
 *     still goes, so no lead is lost, but without the AI flags or the PDF, and the email says it
 *     wasn't checked.
 *
 * Nothing is stored here: the email is the record. Its SES tag is novutalent_brief, which AP counts
 * as an email to the team (features/admin/server/ap/emails.ts, TEAM_TEMPLATES).
 *
 * Phase 2 (18 Dec 2026), only while NOVUTALENT_LLM_KEY is set: Claude writes at most three flags
 * for the team (features/novutalent/server/ai.ts), shown in the email as InternalBriefEmail draws
 * them, and the email carries the "Profile brief" PDF (features/novutalent/server/profile-pdf.ts).
 * Neither may cost the client their brief: a flag or PDF that fails is left out and the email goes.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { fromAddress, getMailer, sesKeysSet } from "@shared/emails/mailer";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { isProbeRequest } from "@shared/http/probe-cookie";
import { verifyCaptcha } from "@shared/http/recaptcha";
import logger from "@shared/observability/logger";
import { aiEnabled, briefFlags } from "@features/novutalent/server/ai";
import { profileBriefName, profileBriefPdf } from "@features/novutalent/server/profile-pdf";

/** The sites that may post to novutalent's routes (this one and ../jd). */
export const SITES = new Set(["https://novutalent.com", "https://www.novutalent.com"]);
/** Where the reCAPTCHA tick may come from: those sites' hostnames. */
const HOSTS = new Set([...SITES].map((origin) => new URL(origin).hostname));
const TO = "hr@novutalent.com";
const SEND_TIMEOUT_MS = 8_000;
const MAX_BODY = 200_000;
const CAPTCHA_FAILED = "Captcha failed. Please try again.";
/** The team's warning on a brief Google couldn't check (the circuit was open). */
const UNCHECKED =
  "The reCAPTCHA check couldn't run (Google didn't answer), so this brief wasn't checked for spam.";

/** No line break or NUL may reach a header (the subject, the Reply-To). */
const oneLine = (s: string) => s.replace(/[\r\n\0]+/g, " ").trim();
const field = (max: number) => z.string().trim().max(max);

const schema = z
  .object({
    v: z.literal(1),
    company: field(200).min(1),
    website: field(300).default(""),
    name: field(200).min(1),
    role: field(200).default(""),
    email: z.string().trim().email().max(320),
    phone: field(60).default(""),
    heard: field(80).default(""),
    hp: z.string().max(500).default(""),
    captcha: z.string().min(20).max(10_000),
    answers: z
      .array(z.object({ s: field(80), q: field(200).min(1), a: field(4000).min(1) }).strict())
      .max(120),
  })
  .strict();

export type Brief = z.infer<typeof schema>;

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
const answer = (b: Brief, q: string) => b.answers.find((a) => a.q === q)?.a ?? "";

/** The email: what the team needs first, the AI flags if any, then every answer by the form's steps. */
export function briefEmail(
  b: Brief,
  flags: string[] = [],
  unchecked = false
): { subject: string; text: string; html: string } {
  const roles = answer(b, "Roles");
  const subject = oneLine(`New brief · ${b.company} · ${roles || "a new role"}`).slice(0, 200);
  const facts = (
    [
      ["Contact", [b.name, b.role].filter(Boolean).join(", ")],
      ["Email", b.email],
      ["Phone", b.phone],
      ["Website", b.website],
      ["Seniority", answer(b, "Seniority")],
      ["Start", answer(b, "Ideal start date")],
      ["Budget", answer(b, "Rough monthly budget per person")],
      ["Way of working", answer(b, "Way of working")],
      ["Heard of us", b.heard],
    ] as Array<[string, string]>
  ).filter(([, v]) => v);
  const steps = new Map<string, Array<{ q: string; a: string }>>();
  for (const a of b.answers) steps.set(a.s, [...(steps.get(a.s) ?? []), { q: a.q, a: a.a }]);

  const lead = `${b.company} wants ${roles || "a new hire"}.`;
  const text = [
    lead,
    ...(unchecked ? ["", UNCHECKED] : []),
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    ...(flags.length ? ["", "AI FLAGS", ...flags.map((f) => `- ${f}`)] : []),
    ...[...steps].flatMap(([s, list]) => [
      "",
      s.toUpperCase(),
      ...list.map((x) => `${x.q}: ${x.a}`),
    ]),
    "",
    `Reply to this email to answer ${b.name} directly.`,
  ].join("\n");

  const row = (k: string, v: string) =>
    `<tr><th style="text-align:left;vertical-align:top;padding:6px 16px 6px 0;color:#45454d;font-weight:500;white-space:nowrap">${esc(k)}</th><td style="padding:6px 0;color:#0a0a0b;white-space:pre-wrap">${esc(v)}</td></tr>`;
  const flagBox = flags.length
    ? // eslint-disable-next-line no-secrets/no-secrets -- inline email CSS, not a secret
      `<div style="margin:24px 0 0;border:1px dashed #b42318;padding:14px 18px"><p style="margin:0 0 6px;font-size:10px;line-height:14px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;color:#b42318">AI flags</p><ul style="margin:0;padding-left:18px">${flags.map((f) => `<li style="margin:0 0 4px">${esc(f)}</li>`).join("")}</ul></div>`
    : "";
  // eslint-disable-next-line no-secrets/no-secrets -- inline email CSS, not a secret
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f6;font-family:Manrope,Arial,sans-serif;font-size:14px;line-height:1.5;color:#0a0a0b">
<div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e6e6e8;padding:28px">
<p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:#14245c">New brief</p>
<h1 style="margin:0 0 20px;font-size:22px;line-height:1.3">${esc(lead)}</h1>
${unchecked ? `<p style="margin:0 0 20px;color:#b42318;font-weight:700">${esc(UNCHECKED)}</p>` : ""}
<table style="border-collapse:collapse;width:100%">${facts.map(([k, v]) => row(k, v)).join("")}</table>
${flagBox}
${[...steps]
  .map(
    ([s, list]) =>
      `<h2 style="margin:28px 0 8px;font-size:15px;border-top:1px solid #e6e6e8;padding-top:16px">${esc(s)}</h2><table style="border-collapse:collapse;width:100%">${list.map((x) => row(x.q, x.a)).join("")}</table>`
  )
  .join("")}
<p style="margin:28px 0 0;color:#45454d">Reply to this email to answer ${esc(b.name)} directly.</p>
</div></body></html>`;
  return { subject, text, html };
}

/** The bare address of the sender every LoveIQ email uses: SES sends only from @loveiq.org. */
const senderAddress = () => {
  const from = fromAddress();
  return /<([^>]+)>/.exec(from)?.[1] ?? from;
};

async function sendWithin<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const allowed = origin !== null && SITES.has(origin);
  const cors: Record<string, string> = allowed
    ? { "access-control-allow-origin": origin, vary: "Origin" }
    : {};
  const reply = (status: number, error?: string) =>
    error
      ? NextResponse.json({ error }, { status, headers: cors })
      : new NextResponse(null, { status, headers: cors });

  if (!allowed) return reply(403, "Invalid request.");

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, {
    bucket: "novutalent-brief",
    limit: 5,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) return reply(429, "Please try again later.");

  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply(413, "Invalid input.");
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Not JSON: refused below.
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // A missing or malformed token alone gets the captcha's answer, so the page asks for a new tick.
    const tokenOnly = parsed.error.issues.every((issue) => issue.path[0] === "captcha");
    return reply(400, tokenOnly ? CAPTCHA_FAILED : "Invalid input.");
  }
  const brief = parsed.data;

  if (brief.hp || isProbeRequest(request.headers.get("cookie"))) return reply(204);
  if (!sesKeysSet()) {
    logger.error("novutalent brief: no SES keys, nothing sent");
    return reply(503, "Service unavailable.");
  }
  const check = await verifyCaptcha(brief.captcha, ip, {
    hosts: HOSTS,
    breaker: "recaptcha-novutalent",
  });
  if (check === "failed") return reply(400, CAPTCHA_FAILED);

  // An unchecked brief (Google unreachable) still goes, but no paid model call runs on it.
  const ai = check === "passed" && aiEnabled();
  const [flags, pdf] = ai
    ? await Promise.all([
        briefFlags(brief.answers, ip, [
          brief.name,
          brief.email,
          brief.phone,
          brief.website,
          brief.company,
        ]),
        profileBriefPdf(brief).catch((err: unknown) => {
          logger.error({ err }, "novutalent brief: the profile brief PDF failed, sent without it");
          return null;
        }),
      ])
    : [[], null];
  const { subject, text, html } = briefEmail(brief, flags, check === "unchecked");
  try {
    const sent = await sendWithin(
      SEND_TIMEOUT_MS,
      getMailer().emails.send({
        from: `novutalent briefs <${senderAddress()}>`,
        to: TO,
        replyTo: oneLine(brief.email),
        subject,
        text,
        html,
        tags: [{ name: "template", value: "novutalent_brief" }],
        ...(pdf
          ? {
              attachments: [
                {
                  filename: profileBriefName(brief.company),
                  content: Buffer.from(pdf),
                  contentType: "application/pdf",
                },
              ],
            }
          : {}),
      })
    );
    if (sent.error) {
      logger.error({ error: sent.error }, "novutalent brief: the email was refused");
      return reply(502, "Unable to send your brief.");
    }
  } catch (err) {
    logger.error({ err }, "novutalent brief: the email failed");
    return reply(502, "Unable to send your brief.");
  }
  logger.info(
    { answers: brief.answers.length, flags: flags.length, pdf: pdf !== null, captcha: check },
    "novutalent brief: emailed to the team"
  );
  return reply(204);
}
