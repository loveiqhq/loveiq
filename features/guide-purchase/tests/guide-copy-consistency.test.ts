import { describe, expect, it } from "vitest";
import { UNLOCK_GUIDE_COPY } from "@features/guide-purchase/ui/unlockContent";
import { HERO } from "@features/guides/content/body-confidence";
import { bodyConfidenceEmail } from "@features/newsletter/emails/series";

/**
 * Mark's review of 7 Dec 2026, held on every page that sells or opens the guide: the landing
 * page, the paywall, the guide itself and the newsletter's email 4. A decision made for one
 * of them is made for all of them, so each line is checked on each.
 */

const PAYWALL = UNLOCK_GUIDE_COPY.body_confidence;
const MIRA = "Mira, your body confidence trained AI companion";
/** How Mira was described before (5 Dec and earlier). */
const OLD_MIRA =
  /along the way|for any question|for your questions|private body-confidence companion/;

const email = bodyConfidenceEmail({
  siteUrl: "https://www.loveiq.org",
  firstName: "Alex",
  prefsUrl: "https://www.loveiq.org/api/email-preferences/open?t=t&from=topics",
  unsubscribeUrl: "https://www.loveiq.org/api/email-preferences/open?t=t",
  guideUrl: "https://www.loveiq.org/guides/body-confidence",
  testedAt: "2026-11-03T10:00:00.000Z",
  timeZone: "Europe/Berlin",
  nowMs: Date.parse("2026-12-10T09:00:00.000Z"),
});

describe("Mira, in the same words everywhere the guide is sold or read", () => {
  it.each([
    ["the guide's hero", HERO.lead],
    ["the paywall's and the landing page's list", PAYWALL.features.map((f) => f.text).join(" · ")],
    [
      "the paywall's why-cards",
      PAYWALL.why.map((c) => `${c.lead ?? ""}${c.emph} ${c.body}`).join(" · "),
    ],
  ])("%s", (_where, text) => {
    expect(text).toContain(MIRA);
    expect(text).not.toMatch(OLD_MIRA);
  });

  it("email 4 says it too, in its HTML and its plain text", () => {
    for (const part of [email.html, email.text]) {
      expect(part).toContain("Your body confidence trained AI companion");
      expect(part).not.toMatch(OLD_MIRA);
    }
  });
});
