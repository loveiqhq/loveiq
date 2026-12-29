/**
 * Renders every email a customer can receive today to plain HTML files, for the production
 * mirror's Emails canvas. Sample data only (Alex, example links); nothing is sent.
 *
 *   NEXT_PUBLIC_SITE_URL=https://www.loveiq.org npx tsx scripts/production-mirror/emails.ts --out <dir>
 *
 * Writes <dir>/_emails/<key>.html and <dir>/_emails/index.json ([{key, code, name, when, subject}]).
 * LIVE lists the codes whose switches are on in production; edit it when one is switched on or off.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { TRIALS } from "../email-trials";
import { reportAllEmail } from "@features/report/server/emails/report-all";
import { reportAllBEmail } from "@features/report/server/emails/report-all-b";
import { reportFullEmail } from "@features/report/server/emails/report-full";
import { reportFullBEmail } from "@features/report/server/emails/report-full-b";
import { reportSharedEmail } from "@features/report/server/emails/report-shared";
import { reportSharedBEmail } from "@features/report/server/emails/report-shared-b";
import { reportSharedCEmail } from "@features/report/server/emails/report-shared-c";
import { inviteEmail } from "@features/invite/emails/invite";
import { inviteBEmail } from "@features/invite/emails/invite-b";
import { guideConfirmationEmail } from "@features/guide-purchase/server/emails/confirmation";
import {
  emailChangedNotice,
  passkeyAddedNotice,
  signInCodeEmail,
} from "@features/mira/server/sign-in";

const i = process.argv.indexOf("--out");
const OUT = join(
  resolve((i > 0 ? process.argv[i + 1] : undefined) ?? "tmp/production-mirror"),
  "_emails"
);
const SITE = "https://www.loveiq.org";
const UNSUB = SITE + "/api/unsubscribe?token=sample";
const REPORT = SITE + "/report/REPORT-TOKEN";

/** Journey emails sent in production now (system_flags, 12 Dec 2026). Pay to start (S2-S5) and the newsletter (NL) are off. */
const LIVE = new Set(["R1", "R2", "I1", "I2", "I3", "I4", "U1", "C1", "C2", "C3", "C4"]);

type Built = { subject?: string; html?: string } | string;
const OTHERS: { key: string; code: string; name: string; when: string; build: () => Built }[] = [
  {
    key: "receipt-all-a",
    code: "P1 A",
    name: "All 14 reports unlocked (A)",
    when: "Purchase of all reports, A/B by recipient.",
    build: () =>
      reportAllEmail({
        firstName: "Alex",
        reportUrl: REPORT,
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "receipt-all-b",
    code: "P1 B",
    name: "All 14 reports unlocked (B)",
    when: "Purchase of all reports, A/B by recipient.",
    build: () =>
      reportAllBEmail({
        firstName: "Alex",
        reportUrl: REPORT,
        siteUrl: SITE,
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "receipt-full-a",
    code: "P2 A",
    name: "Another archetype's full report (A)",
    when: "Purchase of one more archetype, A/B by recipient.",
    build: () =>
      reportFullEmail({
        firstName: "Alex",
        reportUrl: REPORT,
        siteUrl: SITE,
        unlockedArchetype: "Tender Devotee",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "receipt-full-b",
    code: "P2 B",
    name: "Another archetype's full report (B)",
    when: "Purchase of one more archetype, A/B by recipient.",
    build: () =>
      reportFullBEmail({
        firstName: "Alex",
        reportUrl: REPORT,
        siteUrl: SITE,
        unlockedArchetype: "Tender Devotee",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "invite-a",
    code: "F1 A",
    name: "Invite to a friend (A)",
    when: "A reader invites someone from the report, A/B.",
    build: () =>
      inviteEmail({
        ctaUrl: SITE + "/?invite=sample",
        referrerName: "Alex",
        siteUrl: SITE,
        personalMessage: "",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "invite-b",
    code: "F1 B",
    name: "Invite to a friend (B)",
    when: "A reader invites someone from the report, A/B.",
    build: () =>
      inviteBEmail({
        ctaUrl: SITE + "/?invite=sample",
        referrerName: "Alex",
        siteUrl: SITE,
        personalMessage: "",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "shared-a",
    code: "F2 A",
    name: "Report shared with you (A)",
    when: "A reader shares the report, A/B/C.",
    build: () =>
      reportSharedEmail({
        ownerFirstName: "Alex",
        recipientFirstName: "Sam",
        shareUrl: REPORT + "?share=sample",
        siteUrl: SITE,
        personalMessage: "",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "shared-b",
    code: "F2 B",
    name: "Report shared with you (B)",
    when: "A reader shares the report, A/B/C.",
    build: () =>
      reportSharedBEmail({
        ownerFirstName: "Alex",
        recipientFirstName: "Sam",
        shareUrl: REPORT + "?share=sample",
        siteUrl: SITE,
        personalMessage: "",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "shared-c",
    code: "F2 C",
    name: "Report shared with you (C)",
    when: "A reader shares the report, A/B/C.",
    build: () =>
      reportSharedCEmail({
        ownerFirstName: "Alex",
        recipientFirstName: "Sam",
        shareUrl: REPORT + "?share=sample",
        siteUrl: SITE,
        personalMessage: "",
        unsubscribeUrl: UNSUB,
      }),
  },
  {
    key: "guide-confirmation",
    code: "G1",
    name: "Body confidence guide is open",
    when: "Guide purchase (guide_paywall on).",
    build: () =>
      guideConfirmationEmail({
        guide: "body_confidence",
        amountText: "€3.99",
        openUrl: SITE + "/mira/guide/open?t=sample",
        siteUrl: SITE,
      }),
  },
  {
    key: "guide-confirmation-novelty",
    code: "G2",
    name: "Novelty and Play guide is open",
    when: "Guide purchase (guide_paywall on).",
    build: () =>
      guideConfirmationEmail({
        guide: "novelty_play",
        amountText: "€3.99",
        openUrl: SITE + "/mira/guide/open?t=sample",
        siteUrl: SITE,
      }),
  },
  {
    key: "mira-code",
    code: "M1",
    name: "Mira sign-in code",
    when: "Signing in to Mira.",
    build: () => signInCodeEmail("48213906"),
  },
  {
    key: "mira-code-new-address",
    code: "M2",
    name: "Mira code for a new address",
    when: "Mira settings, changing the email address.",
    build: () => signInCodeEmail("48213906", "new-address"),
  },
  {
    key: "mira-email-changed",
    code: "M3",
    name: "Mira email address changed",
    when: "After the email address changes.",
    build: () => emailChangedNotice("a•••@example.com"),
  },
  {
    key: "mira-passkey-added",
    code: "M4",
    name: "Mira passkey added",
    when: "A passkey is added to the account.",
    build: () => passkeyAddedNotice("iPhone · Safari", "Berlin"),
  },
];

mkdirSync(OUT, { recursive: true });
const index: { key: string; code: string; name: string; when: string; subject: string }[] = [];
const save = (key: string, code: string, name: string, when: string, built: Built) => {
  const html = typeof built === "string" ? built : built.html;
  if (!html) throw new Error("no html for " + key);
  writeFileSync(join(OUT, key + ".html"), html);
  index.push({
    key,
    code,
    name,
    when,
    subject: typeof built === "string" ? "" : built.subject || "",
  });
};
// "-pts" trials are the pay-to-start versions (switch off).
for (const t of TRIALS)
  if (LIVE.has(t.code) && !t.key.endsWith("-pts"))
    save(t.key, t.code, t.name, t.when, t.build() as Built);
for (const o of OTHERS) save(o.key, o.code, o.name, o.when, o.build());
writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 2));
console.log("emails rendered: " + index.length + " -> " + OUT);
// The mailer import keeps a handle open; nothing is pending once the files are written.
process.exit(0);
