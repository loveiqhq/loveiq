// @vitest-environment jsdom
/**
 * Stories 2 (Your profile) and 3 (How your libido works), drawn from test people whose texts are
 * their own Text Library ids: each slot shows the id or engine value it should, the style cards light
 * up by desire style, and the markers sit where Sanjin's generator puts them.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FC } from "react";
import { afterEach, describe, expect, it } from "vitest";

import HowYourLibidoWorks from "@features/libido-blueprint/ui/report/screens/HowYourLibidoWorks";
import Profile from "@features/libido-blueprint/ui/report/screens/Profile";
import type { LibidoReportPayload, ScreenProps } from "@features/libido-blueprint/ui/report/types";

import { testPayload, type TestPerson } from "./reportFixture";

afterEach(cleanup);

/**
 * A payload whose list cells ("A · B") and two style rows ("Name. Text") get stand-in parts, to see
 * which part lands where: the fixture's texts are bare ids.
 */
function payloadOf(name: TestPerson, unlocked = true): LibidoReportPayload {
  const p = testPayload(name, unlocked);
  Object.assign(p.statics, {
    "C02-MAP-LEVELS": "lv-more · lv-like · lv-less",
    "C02-SCALE-BANDS": "b0 · b1 · b2 · b3 · b4",
    "C02-LINES-SCALE": "s-less · s-avg · s-more",
    "C02-LINES-NAMES": "line-P · line-O · line-S",
    "C02-STYLE-SPONT": "name-spon. rest-spon",
    "C02-STYLE-RESP": "name-resp. rest-resp",
  });
  return p;
}

function draw(Screen: FC<ScreenProps>, name: TestPerson, edit?: (p: LibidoReportPayload) => void) {
  const p = payloadOf(name);
  edit?.(p);
  const key = Screen === Profile ? "profile" : "how";
  render(<Screen payload={p} screen={p.screens.find((sc) => sc.key === key)!} go={() => {}} />);
  return p;
}

/** The slider rows under a heading: each row's text (name, then the band a screen reader hears) and knob. */
function sliders(list: HTMLElement) {
  return within(list)
    .getAllByRole("listitem")
    .map((li) => ({
      said: li.firstElementChild!.textContent,
      knob: li.querySelector<HTMLElement>("[style]")!.style.left,
    }));
}
const listUnder = (heading: string) =>
  within(screen.getByRole("heading", { name: heading }).parentElement!).getByRole("list");

/** Which style cards are lit, by their names. */
const lit = () =>
  screen
    .getAllByRole("listitem")
    .filter((li) => li.getAttribute("aria-current") === "true")
    .map((li) => li.querySelector("span")!.textContent);

const pos = (v: string) => Number(/calc\(([\d.]+)%/.exec(v)![1]);

/** The map's tip, opened from the dot: each dial's text (title, then its band) and knob in %. */
const tipDials = (you: HTMLElement) =>
  [
    ...document.getElementById(you.getAttribute("aria-controls")!)!.querySelectorAll(".sr-only"),
  ].map((sr) => ({
    said: sr.parentElement!.textContent,
    knob: pos(
      sr.parentElement!.parentElement!.querySelector<HTMLElement>("[style*='left']")!.style.left
    ),
  }));

describe("story 2, your profile", () => {
  it("Mia: every slot from its id, the ranked sources and the desire lines on their sliders", () => {
    const p = draw(Profile, "Mia");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C02-TITLE");
    for (const id of ["C02-STYLE-HEAD", "C02-ON-HEAD", "C02-OFF-HEAD", "C02-LINES-HEAD"])
      expect(screen.getByRole("heading", { level: 2, name: id })).toBeInTheDocument();
    expect(screen.getByText("C02-LINES-NORM")).toBeInTheDocument();

    // Ranked as the engine ranks them, knob at the percentile, band from level3 (Mia's board).
    const names = (rank: typeof p.report.ch2.on_rank) => rank.map((r, i) => `${i + 1}. ${r.name}`);
    const [a1, a2, a3] = names(p.report.ch2.on_rank);
    expect(sliders(listUnder("C02-ON-HEAD"))).toEqual([
      { said: `${a1}, s-more`, knob: "94%" },
      { said: `${a2}, s-more`, knob: "73%" },
      { said: `${a3}, s-avg`, knob: "65%" },
    ]);
    const [b1, b2, b3] = names(p.report.ch2.off_rank);
    expect(sliders(listUnder("C02-OFF-HEAD"))).toEqual([
      { said: `${b1}, s-more`, knob: "93%" },
      { said: `${b2}, s-more`, knob: "82%" },
      { said: `${b3}, s-more`, knob: "73%" },
    ]);
    expect(sliders(listUnder("C02-LINES-HEAD"))).toEqual([
      { said: "line-P, s-less", knob: "11%" },
      { said: "line-O, s-avg", knob: "59%" },
      { said: "line-S, s-avg", knob: "64%" },
    ]);

    // Style S4: the responsive card is lit, its name from C02-STYLE-RESP, its text from C03-CARD-RESP.
    expect(lit()).toEqual(["name-resp"]);
    expect(screen.getByText("C03-CARD-SPON")).toBeInTheDocument();
    expect(screen.getByText("C03-CARD-RESP")).toBeInTheDocument();
  });

  it("Mia: the map names both dials, puts her dot where the board does, and opens the five bands", async () => {
    const user = userEvent.setup();
    draw(Profile, "Mia");
    expect(
      screen.getByRole("img", { name: "C02-MAP-ON: lv-more. C02-MAP-OFF: lv-more." })
    ).toBeInTheDocument();
    expect(screen.getByText("C02-MAP-CENTER")).toBeInTheDocument();

    const you = screen.getByRole("button", { name: "C02-MAP-YOU" });
    // The board: left 80.8 %, top 20.2 %; the server places the dot, from the exact z scores.
    expect([pos(you.style.left), pos(you.style.top)]).toEqual([80.8, 20.2]);

    expect(you).toHaveAttribute("title", "C02-MAP-HINT");
    expect(you).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("C02-SCALE-ON")).toBeNull();
    await user.click(you);
    expect(you).toHaveAttribute("aria-expanded", "true");
    // Both dials in the top band (band5i 4), knobs where her board has them (88 and 89).
    expect(tipDials(you)).toEqual([
      { said: "C02-SCALE-ON, b4", knob: 87.9 },
      { said: "C02-SCALE-OFF, b4", knob: 88.9 },
    ]);
    await user.click(you);
    expect(screen.queryByText("C02-SCALE-ON")).toBeNull();
  });

  it("keeps a tip knob inside the bar segment of its band (Nina's turn-off, 34th percentile)", async () => {
    const user = userEvent.setup();
    const p = draw(Profile, "Nina");
    expect([p.report.results.pct.BRK, p.report.results.band5i.BRK]).toEqual([34, 2]);
    const you = screen.getByRole("button", { name: "C02-MAP-YOU" });
    await user.click(you);
    // "Average" is the bar's middle segment, 38 to 62 % (the board's 16/22/24/22/16).
    expect(tipDials(you)).toEqual([
      { said: "C02-SCALE-ON, b2", knob: 55 },
      { said: "C02-SCALE-OFF, b2", knob: 40 },
    ]);
  });

  it("puts each dot in the square its two bands name", () => {
    const square = (name: TestPerson) => {
      draw(Profile, name);
      const you = screen.getByRole("button", { name: /C02-MAP-YOU/ });
      const third = (v: number) => (v < 30 ? 0 : v > 70 ? 2 : 1);
      const at = [third(pos(you.style.left)), third(pos(you.style.top))];
      const label = screen.getByRole("img").getAttribute("aria-label");
      cleanup();
      return { at, label };
    };
    // [across: turned off, down: turned on]; the top of the map is "more turned on".
    expect(square("Sara")).toEqual({
      at: [2, 2],
      label: "C02-MAP-ON: lv-less. C02-MAP-OFF: lv-more.",
    });
    expect(square("Jonas")).toEqual({
      at: [2, 1],
      label: "C02-MAP-ON:men: lv-like. C02-MAP-OFF:men: lv-more.",
    });
    expect(square("Nina")).toEqual({
      at: [1, 1],
      label: "C02-MAP-ON: lv-like. C02-MAP-OFF: lv-like.",
    });
  });

  it("lights the style cards by desire style: none for Sara, spontaneous for Jonas, both for Nina", () => {
    draw(Profile, "Sara");
    expect(lit()).toEqual([]);
    cleanup();
    draw(Profile, "Jonas");
    expect(lit()).toEqual(["name-spon"]);
    // A man reads the men's rows.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C02-TITLE:men");
    expect(screen.getByText("C02-LINES-NORM:men")).toBeInTheDocument();
    expect(screen.getByText("C03-CARD-SPON:men")).toBeInTheDocument();
    cleanup();
    draw(Profile, "Nina");
    expect(lit()).toEqual(["name-spon", "name-resp"]);
  });

  it("Sara, with no partner: her lines and her own ranking", () => {
    const p = draw(Profile, "Sara");
    expect(p.hasPartner).toBe(false);
    expect(sliders(listUnder("C02-LINES-HEAD"))).toEqual([
      { said: "line-P, s-less", knob: "14%" },
      { said: "line-O, s-avg", knob: "38%" },
      { said: "line-S, s-less", knob: "18%" },
    ]);
    expect(sliders(listUnder("C02-ON-HEAD")).map((r) => r.said)).toEqual(
      p.report.ch2.on_rank.map(
        ({ name, band }, i) =>
          `${i + 1}. ${name}, ${{ low: "s-less", middle: "s-avg", high: "s-more" }[band]}`
      )
    );
  });
});

describe("story 2 before payment (board Report-Mia-02-Profile-Locked)", () => {
  it("holds back the top two of each: their place shows, their names stay on the server", () => {
    const paid = payloadOf("Mia").report.ch2;
    const free = payloadOf("Mia", false);
    render(<Profile payload={free} screen={free.screens[1]!} go={() => {}} />);

    expect(sliders(listUnder("C02-ON-HEAD"))).toEqual([
      { said: "1. In your full report, s-more", knob: "94%" },
      { said: "2. Also in your full report, s-more", knob: "73%" },
      { said: `3. ${paid.on_rank[2]!.name}, s-avg`, knob: "65%" },
    ]);
    expect(sliders(listUnder("C02-OFF-HEAD"))).toEqual([
      { said: "1. In your full report, s-more", knob: "93%" },
      { said: "2. Also in your full report, s-more", knob: "82%" },
      { said: `3. ${paid.off_rank[2]!.name}, s-more`, knob: "73%" },
    ]);
    const sent = JSON.stringify(free);
    for (const { name } of [...paid.on_rank.slice(0, 2), ...paid.off_rank.slice(0, 2)])
      expect(sent).not.toContain(name);
  });

  it("sends no score of a single source, paid or not: only the dials and the desire lines", () => {
    for (const unlocked of [true, false]) {
      const { results } = payloadOf("Mia", unlocked).report;
      expect(Object.keys(results).sort()).toEqual([
        "band3",
        "band5",
        "band5i",
        "level3",
        "map",
        "pct",
      ]);
      expect(Object.keys(results.pct)).toEqual(["ACC", "BRK", "P", "O", "S"]);
      expect(Object.keys(results.level3)).toEqual(["P", "O", "S"]);
    }
  });
});

describe("story 3, how your libido works", () => {
  it("Mia: her chapter 3 texts in the board's order, the dials on their sliders", () => {
    const p = draw(HowYourLibidoWorks, "Mia");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C03-HEAD-S4");
    const dials = screen.getByRole("figure");
    expect(sliders(within(dials).getByRole("list"))).toEqual([
      { said: "C02-SCALE-ON, s-more", knob: "88%" },
      { said: "C02-SCALE-OFF, s-more", knob: "89%" },
    ]);
    expect(within(dials).getByText(p.report.ch2.norm_label)).toBeInTheDocument();

    const order = [
      "C03-DIAL-HH",
      p.report.ch3.rarity,
      "C03-KEY-HH",
      "C02-STYLE-HEAD",
      "C03-STYLE-S4",
      "C03-CARD-SPON",
      "C03-CARD-RESP",
      "C03-EXPL-S4",
      "C03-RES-HEAD",
      "C03-RES-L3",
      "C03-RES-L2",
      "C03-PTR-S4",
      "C03-TIP-BOTH",
    ];
    const text = document.body.textContent!;
    const at = order.map((t) => text.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(screen.getByRole("heading", { level: 2, name: "C02-STYLE-HEAD" })).toBeInTheDocument();
    expect(listUnder("C03-RES-HEAD")).toBeInTheDocument();
    expect(lit()).toEqual(["name-resp"]);
  });

  it("Jonas, Sara and Nina get their own heads, dials, research lines and tips", () => {
    draw(HowYourLibidoWorks, "Jonas");
    for (const id of [
      "C03-HEAD-S2",
      "C03-DIAL-MH",
      "C03-KEY-MH",
      "C03-RES-L4",
      "C03-RES-L2",
      "C03-TIP-BOTH",
    ])
      expect(screen.getByText(`${id}:men`)).toBeInTheDocument();
    expect(lit()).toEqual(["name-spon"]);
    cleanup();

    draw(HowYourLibidoWorks, "Sara");
    for (const id of [
      "C03-HEAD-S0",
      "C03-DIAL-LH",
      "C03-RES-L5",
      "C03-RES-L6",
      "C03-PTR-S0",
      "C03-TIP-S0",
    ])
      expect(screen.getByText(id)).toBeInTheDocument();
    expect(sliders(within(screen.getByRole("figure")).getByRole("list"))).toEqual([
      { said: "C02-SCALE-ON, s-less", knob: "24%" },
      { said: "C02-SCALE-OFF, s-more", knob: "73%" },
    ]);
    expect(lit()).toEqual([]);
    cleanup();

    draw(HowYourLibidoWorks, "Nina");
    for (const id of ["C03-HEAD-S3", "C03-DIAL-MM", "C03-STYLE-S3", "C03-EXPL-S3", "C03-TIP-BOTH"])
      expect(screen.getByText(id)).toBeInTheDocument();
    expect(lit()).toEqual(["name-spon", "name-resp"]);
  });

  it("puts the rarity line's share in bold, and leaves a line without one alone", () => {
    const share = (rarity: string) => {
      draw(HowYourLibidoWorks, "Mia", (p) => {
        p.report.ch3.rarity = rarity;
      });
      const b = document.querySelector("p > strong")?.textContent ?? null;
      cleanup();
      return b;
    };
    expect(share("lead only about 1 in 90 women tail")).toBe("only about 1 in 90 women");
    expect(share("lead 3 in 10 men your age tail")).toBe("3 in 10 men your age");
    expect(share("lead about 1 in 12 people your age tail")).toBe("about 1 in 12 people your age");
    expect(share("rarity middle/middle")).toBeNull();
  });

  it("draws the bold of the explainer from its **markup**", () => {
    draw(HowYourLibidoWorks, "Mia", (p) => {
      p.report.ch3.expl = "**First.** Then.";
    });
    expect(screen.getByText("First.").tagName).toBe("STRONG");
  });
});
