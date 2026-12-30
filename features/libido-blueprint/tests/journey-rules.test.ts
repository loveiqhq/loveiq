/**
 * The follow-ups' rules (logic/journey.ts): when each is due, who the holdout keeps back, and a switch
 * for each that ships off and that the team can move.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { EMAIL_NAMES } from "@features/attribution/server/slack-journey";
import { CAMPAIGN_LABELS } from "@shared/emails/unsubscribe-token";

import { CATCH_UP_HOURS, FOLLOW_UPS, isHeldOut, type FollowUp } from "../logic/journey";

const names = Object.keys(FOLLOW_UPS) as FollowUp[];
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const readers = Array.from({ length: 20_000 }, (_, i) => `00000000-0000-4000-8000-${i}`);
const held = (name: FollowUp) => readers.filter((id) => isHeldOut(name, id));

describe("the follow-ups", () => {
  it("come when Mark's journey board says", () => {
    expect(
      Object.fromEntries(names.map((n) => [n, [FOLLOW_UPS[n].hours, FOLLOW_UPS[n].after]]))
    ).toEqual({
      libido_full_report: [3, "survey"],
      libido_choose_price: [24, "survey"],
      libido_price_reminder: [48, "survey"],
      libido_rest_of_report: [72, "survey"],
      libido_chapter_teaser: [96, "survey"],
      libido_founder_call: [120, "survey"],
      libido_still_yours: [144, "survey"],
      libido_what_held_you_back: [168, "survey"],
      libido_back_into_report: [24, "payment"],
      libido_invite_friend: [72, "payment"],
      libido_invite_again: [120, "payment"],
      // Its board says "a thumbs up", which this report can't give.
      libido_trustpilot_review: [168, "payment"],
    });
  });

  it("never fall on the same day, however late one goes", () => {
    for (const after of ["survey", "payment"]) {
      const hours = names
        .filter((n) => FOLLOW_UPS[n].after === after)
        .map((n) => FOLLOW_UPS[n].hours);
      hours.sort((a, b) => a - b);
      hours
        .slice(1)
        .forEach((h, i) => expect(h - (hours[i]! + CATCH_UP_HOURS)).toBeGreaterThan(12));
    }
  });

  it("keep back 2 in 10 readers each, and none of the price email and the review's", () => {
    for (const name of names) {
      const share = held(name).length / readers.length;
      if (["libido_choose_price", "libido_trustpilot_review"].includes(name)) expect(share).toBe(0);
      else expect(share).toBeCloseTo(0.2, 1);
    }
  });

  it("are drawn each on its own", () => {
    const first = new Set(held("libido_rest_of_report"));
    const both = held("libido_chapter_teaser").filter((id) => first.has(id)).length;
    expect(both / readers.length).toBeCloseTo(0.04, 2);
  });

  it("each have a name the team reads, when one brings a reader back and when one is their last", () => {
    for (const name of [...names, "libido_state_of_desire"]) {
      expect(EMAIL_NAMES.get(name), name).toMatch(/^Libido Blueprint /);
      expect(CAMPAIGN_LABELS[name], name).toMatch(/^Libido Blueprint /);
    }
  });

  it("each have a switch that ships off and that the team can move", () => {
    const files = ["20261229230000_libido_blueprint_emails", "20261230150000_libido_review_email"];
    const seeds = files.map((f) => read(`supabase/migrations/${f}.sql`)).join("\n");
    const undo = files.map((f) => read(`supabase/rollbacks/${f}_down.sql`)).join("\n");
    const admin = read("app/api/admin/system-flags/route.ts");
    const flags = [...seeds.matchAll(/^ {2}\('(email_libido_[a-z0-9]+)', false,$/gm)].map(
      (m) => m[1]
    );
    // The follow-ups', and the State of Desire code's.
    expect(flags.sort()).toEqual(
      [...names.map((n) => FOLLOW_UPS[n].flag), "email_libido_sd"].sort()
    );
    for (const flag of flags) {
      expect(undo).toContain(`'${flag}'`);
      expect(admin).toContain(`"${flag}",`);
    }
  });
});
