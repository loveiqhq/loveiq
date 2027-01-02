import { describe, expect, it } from "vitest";
import {
  find,
  group,
  GROUPS,
  question,
  QUESTIONS,
  quote,
  sayingSo,
  shares,
} from "@features/ask/logic/examples";

describe("Ask LoveIQ: example answers", () => {
  it("gives whole percents that make 100 for every question and group", () => {
    for (const q of QUESTIONS)
      for (const g of GROUPS) {
        const s = shares(q, g);
        if (!s) continue;
        expect([q.id, g.id, s.reduce((a, n) => a + n, 0)]).toEqual([q.id, g.id, 100]);
      }
  });

  it("gives no number for fewer than 100 people", () => {
    expect(shares(question("close"), group("nonbinary"))).toBeNull();
  });

  it("writes one sentence to quote", () => {
    const [q, g] = [question("close"), group("women")];
    const s = shares(q, g)!;
    expect(quote(q, g, s)).toBe(
      `${sayingSo(s)}% of women say they need to feel emotionally close before they want sex.`
    );
    expect(sayingSo(s)).toBeGreaterThan(sayingSo(shares(q, group("men"))!));
  });

  it("finds the question someone means, and says so when there is none", () => {
    expect(find("").length).toBe(QUESTIONS.length);
    expect(find("do people plan sex?")[0]!.id).toBe("planned");
    expect(find("Who wants more variety?")[0]!.id).toBe("variety");
    expect(find("bitcoin")).toEqual([]);
  });

  it("falls back to the first question and everyone for an unknown address", () => {
    expect([question("x").id, group(undefined).id]).toEqual(["close", "all"]);
  });
});
