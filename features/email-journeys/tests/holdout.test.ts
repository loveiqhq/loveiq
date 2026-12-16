import { describe, expect, it } from "vitest";
import { EMAIL_STAGES } from "../logic/catalog";
import { HELD_OUT_EMAILS, isHeldOut } from "../logic/holdout";

/**
 * Mark's Choose to Pay board: "Every new email gets a 10–20% holdout", except You choose the
 * price ("Everyone in this step gets it: no gift, no holdout"). 2 in 10 of each other new
 * email's readers are kept back, each email drawn on its own.
 */

const READERS = Array.from({ length: 20_000 }, (_, i) => 100_000 + i);
const heldOf = (email: string) => READERS.filter((sub) => isHeldOut(email, sub));

describe("the Choose to Pay holdout", () => {
  it("holds out the price reminder and the three emails after the Core Archetype, nothing else", () => {
    expect([...HELD_OUT_EMAILS].sort()).toEqual(
      [EMAIL_STAGES.i4Price, EMAIL_STAGES.u2, EMAIL_STAGES.u3, EMAIL_STAGES.u5].sort()
    );
    const others = Object.values(EMAIL_STAGES).filter(
      (stage) => !(HELD_OUT_EMAILS as readonly string[]).includes(stage)
    );
    expect(others).toContain(EMAIL_STAGES.i3Price);
    for (const stage of others) expect(heldOf(stage)).toEqual([]);
  });

  it("keeps back 2 in 10 of each held-out email's readers", () => {
    for (const email of HELD_OUT_EMAILS) {
      const share = heldOf(email).length / READERS.length;
      expect(share).toBeGreaterThan(0.19);
      expect(share).toBeLessThan(0.21);
    }
  });

  it("draws a reader the same way every time", () => {
    const first = heldOf(EMAIL_STAGES.u2);
    expect(heldOf(EMAIL_STAGES.u2)).toEqual(first);
  });

  it("draws each email on its own, so one email's holdout is not another's", () => {
    const u2 = new Set(heldOf(EMAIL_STAGES.u2));
    const both = heldOf(EMAIL_STAGES.u3).filter((sub) => u2.has(sub)).length / READERS.length;
    // Independent draws overlap on 2 in 10 of 2 in 10: 4 in 100.
    expect(both).toBeGreaterThan(0.03);
    expect(both).toBeLessThan(0.05);
  });
});
