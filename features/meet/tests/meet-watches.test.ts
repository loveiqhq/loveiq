import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bark,
  createWatches,
  hourly,
  LIST_ASK,
  message,
  parseAsked,
  WATCH_ASK,
  watchFile,
  type Rule,
} from "@features/meet/server/watches";

const at = (iso: string) => Date.parse(iso);
/** 29 December 2026, 11:00 in Berlin. */
const TUESDAY = at("2026-12-29T10:00:00Z");

/** The alarms' file, in memory: another process is another `createWatches` on the same one. */
const memory = (text = "[]") => ({
  read: () => text,
  write(next: string) {
    text = next;
  },
});
const CONVERSION: Rule = {
  metric: "paid_conversion",
  comparison: "below",
  value: 3,
  window: "7 days",
};
const SALES: Rule = { metric: "sales", comparison: "reaches", value: 50, window: "this month" };
const ADS: Rule = { metric: "ad_spend", comparison: "above", value: 100, window: "yesterday" };
const ana = { who: "Ana Test", said: "tell me when …", lang: "en" as const };
const ben = { ...ana, who: "Ben Test" };

describe("alarms: which requests the model takes a look at", () => {
  it.each([
    "tell me when paid conversion falls below 3%.",
    "can you let me know if nobody finishes a survey for a day?",
    "warn me when ad spend goes above 100 euros a day",
    "warned me when ad spend goes above 100 euros a day.",
    "remind me once we have 50 sales",
    "set an alert for 100 euros of ad spend",
    "give me a heads-up when revenue passes 1000",
    "I want to know as soon as we reach 50 sales",
    "Tell us as soon as we reach 50 sales",
    "keep an eye on revenue",
    "watch paid conversion for me",
    "what are you watching?",
    "stop watching the conversion",
    "forget that alarm",
    "sag mir, wenn die Bezahlquote unter 3 % fällt",
    "Gib mir bitte Bescheid, sobald wir 50 Verkäufe haben",
    "kannst du mir sagen, wenn der Umsatz steigt?",
    "was beobachtest du?",
    "lösch den Alarm",
    "javi mi kad prodaja padne ispod 5",
    "reci mi kada dođemo do 50 prodaja",
    "obavesti me ako niko ne završi anketu",
    "možeš li mi javiti kad bude 50 prodaja",
    "šta pratiš",
    "prestani pratiti konverziju",
  ])("%s", (request) => expect(WATCH_ASK.test(request)).toBe(true));

  it.each([
    "how many reports did we sell in November?",
    "tell me what we decided about the price",
    "did people watch the video on the landing page?",
    "remember that the price test ends on 10 January",
    "sag mir, wann das nächste Meeting ist",
    "wie viele Berichte haben wir verkauft?",
    "koliko smo izvještaja prodali u novembru",
  ])("not: %s", (request) => expect(WATCH_ASK.test(request)).toBe(false));
});

it("knows the question what he watches by itself", () => {
  for (const q of [
    "what are you watching?",
    "What are you watching for me right now?",
    "which alarms do I have?",
    "was beobachtest du?",
    "welche Alarme gibt es?",
    "šta pratiš",
    "koje alarme imaš",
  ])
    expect([q, LIST_ASK.test(q)]).toEqual([q, true]);
  for (const q of ["what caused the alarm in the ops channel?", "stop watching the conversion"])
    expect([q, LIST_ASK.test(q)]).toEqual([q, false]);
});

describe("alarms: what someone asked for, from the model's JSON", () => {
  const asked = (o: Record<string, unknown>) =>
    parseAsked(`Here it is: ${JSON.stringify({ do: "watch", window: null, ...o })}`);

  it.each([
    // "tell me when paid conversion falls below 3%"
    [["paid_conversion", "below", 3, null], "7 days"],
    // "tell me when we reach 50 sales": this month unless they say otherwise
    [["sales", "reaches", 50, null], "this month"],
    [["sales", "reaches", 50, "7 days"], "7 days"],
    // "… more than 1,000 visitors a day" shows while the day runs
    [["visitors", "above", 1000, "today"], "today"],
    // a day so far is low every morning, so "nobody for a day" waits for its end
    [["submissions", "below", 1, "today"], "yesterday"],
    // the day's ad spend comes in once it's over
    [["ad_spend", "above", 100, "today"], "yesterday"],
    [["cac", "above", 40, "today"], "yesterday"],
    // and a month so far is low on its first days
    [["sales", "below", 50, "this month"], "30 days"],
    [["paid_conversion", "below", 3, "this month"], "this month"],
    [["visitors", "below", 500, null], "7 days"],
  ] as const)("%j looks at: %s", ([metric, comparison, value, window], looksAt) => {
    expect(asked({ metric, comparison, value, window })).toEqual({
      do: "watch",
      rule: { metric, comparison, value, window: looksAt },
    });
  });

  it.each(["below", "reaches"])("takes %s zero for none at all", (comparison) => {
    expect(asked({ metric: "sales", comparison, value: 0, window: "today" })).toEqual({
      do: "watch",
      rule: { metric: "sales", comparison: "below", value: 1, window: "yesterday" },
    });
  });

  it.each([
    ["none said", "sales", null],
    ["not a number", "sales", "fifty"],
    ["less than nothing", "sales", -5],
    ["more than everyone", "paid_conversion", 250],
    ["a rate of nothing", "paid_conversion", 0],
  ])("needs a number it can use: %s", (_what, metric, value) => {
    expect(asked({ metric, comparison: "below", value })).toEqual({ do: "number" });
  });

  it("knows what it can't watch, and what isn't an alarm", () => {
    expect(asked({ metric: "instagram likes", comparison: "above", value: 10 })).toEqual({
      do: "other",
    });
    expect(asked({ metric: "constructor", comparison: "above", value: 10 })).toEqual({
      do: "other",
    });
    expect(parseAsked('{"do": "none"}')).toEqual({ do: "none" });
    expect(parseAsked('{"do": "list"}')).toEqual({ do: "list" });
    expect(parseAsked('{"do": "stop", "alarms": [2]}')).toEqual({ do: "stop", alarms: [2] });
    expect(parseAsked('{"do": "stop"}')).toEqual({ do: "stop", alarms: [] });
  });

  it("makes nothing of a reply that isn't the agreed JSON", () => {
    expect(parseAsked("Sure, I'll tell you!")).toBeNull();
    expect(parseAsked('{"do": "delete everything"}')).toBeNull();
    expect(asked({ metric: "sales", comparison: "sideways", value: 5 })).toBeNull();
  });
});

describe("alarms: kept in one file", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
  const onDisk = () => {
    const dir = mkdtempSync(join(tmpdir(), "watches-"));
    dirs.push(dir);
    return { dir, path: join(dir, "watches.json") };
  };

  it("keeps who asked, when and for what, for the next process to read", () => {
    const { path } = onDisk();
    const now = () => at("2026-12-29T23:30:00Z"); // half past midnight in Berlin
    createWatches({ file: watchFile(path), now }).add({
      ...CONVERSION,
      ...ana,
      said: "their words",
    });
    const [w] = createWatches({ file: watchFile(path), now }).mine("Ana Test");
    expect(w).toMatchObject({ ...CONVERSION, who: "Ana Test", day: "2026-12-30", lang: "en" });
    expect(w).toMatchObject({ said: "their words", id: expect.stringMatching(/\S{8}/) });
  });

  it("is only for its owner to read, and replaced whole", () => {
    const { dir, path } = onDisk();
    const watches = createWatches({ file: watchFile(path), now: () => TUESDAY });
    watches.add({ ...CONVERSION, ...ana });
    const before = statSync(path);
    watches.add({ ...SALES, ...ana });
    expect(before.mode & 0o777).toBe(0o600);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    // another file took its place, so nobody ever reads a half-written one
    expect(statSync(path).ino).not.toBe(before.ino);
    expect(readdirSync(dir)).toEqual(["watches.json"]);
  });

  it("keeps the old one when writing fails", () => {
    const { path } = onDisk();
    const watches = createWatches({ file: watchFile(path), now: () => TUESDAY });
    watches.add({ ...CONVERSION, ...ana });
    mkdirSync(`${path}.${process.pid}`);
    expect(() => watches.add({ ...SALES, ...ana })).toThrow();
    expect(watches.mine("Ana Test")).toHaveLength(1);
  });

  it("never writes over a file it can't read", () => {
    const { path } = onDisk();
    watchFile(path).write("[{ half a file");
    const watches = createWatches({ file: watchFile(path), now: () => TUESDAY });
    expect(() => watches.add({ ...SALES, ...ana })).toThrow();
    expect(readFileSync(path, "utf8")).toBe("[{ half a file");
  });
});

describe("alarms: what he watches", () => {
  const both = () => {
    const file = memory();
    const watches = createWatches({ file, now: () => TUESDAY });
    watches.add({ ...ADS, ...ben });
    watches.add({ ...CONVERSION, ...ana });
    watches.add({ ...SALES, ...ana });
    return watches;
  };

  it("names the asker's own first", () => {
    expect(both().listed("Ana Test", "en")).toBe(
      "Yours: paid conversion below 3% in 7 days; sales at 50 in a month. Ben: ad spend above €100 in a day."
    );
    expect(both().listed("Cora Test", "en")).toMatch(/^Ben: .* Ana: /);
  });

  it("says so when there are none", () => {
    const watches = createWatches({ file: memory(), now: () => TUESDAY });
    expect(watches.listed("Ana Test", "en")).toBe("I'm not watching anything.");
  });

  it("stops the one it's told to and no other", () => {
    const watches = both();
    expect(watches.stop([watches.mine("Ana Test")[0]!], "en")).toBe(
      "I've stopped watching paid conversion below 3% in 7 days."
    );
    expect(watches.listed("Ana Test", "en")).toBe(
      "Yours: sales at 50 in a month. Ben: ad spend above €100 in a day."
    );
    expect(watches.stop([], "en")).toBe("I'm not watching that for you.");
  });

  it("speaks German and Bosnian", () => {
    expect(both().listed("Ana Test", "de").replace(/\s/g, " ")).toBe(
      "Deine: Bezahlquote bei weniger als 3 % in 7 Tagen; Verkäufe bei 50 in einem Monat. Ben: Werbeausgaben bei mehr als 100 € an einem Tag."
    );
    expect(both().listed("Ana Test", "bs").replace(/\s/g, " ")).toBe(
      "Tvoji: stopa plaćanja ako padne ispod 3% u 7 dana; prodaje kad bude 50 u mjesecu. Ben: trošak oglasa ako pređe 100 € u danu."
    );
  });
});

/** The dashboard's summary for a period, as get_business_numbers writes it. */
const summary = (
  o: { sales?: number; payers?: number; surveys?: number; spend?: number; visitors?: number } = {}
) => {
  const { sales = 0, payers = sales, surveys = 0, spend = 0, visitors = 0 } = o;
  const average = sales ? `€1.99 · ${sales} sale${sales === 1 ? "" : "s"}` : "— · 0 sales";
  return [
    `- Visitors: ${visitors.toLocaleString("en-US")} · Unique daily visits`,
    `- Survey submission CVR: 3.3% · ${surveys} submissions`,
    `- Payment CVR: ${surveys ? ((100 * payers) / surveys).toFixed(1) + "%" : "—"} · of submissions · ${payers} paid so far`,
    `- Revenue: €${Number.isInteger(sales * 1.99) ? sales * 1.99 : (sales * 1.99).toFixed(2)}`,
    `- Avg. payment: ${average}`,
    `- CAC (paid): ${sales ? "€" + (spend / sales).toFixed(2) : "—"} · Google Ads spend ÷ paying customers`,
    `Behind those: ${sales} paid sales; Google Ads spend €${spend.toFixed(2)}.`,
  ].join("\n");
};
/** The dashboard: what it has per period ("2026-12-22 to 2026-12-28"), and every period it was asked for. */
const dashboard = (by: Record<string, string | Error>) => {
  const asked: string[] = [];
  const numbers = async (p: { since: string; until: string }) => {
    const period = `${p.since} to ${p.until}`;
    asked.push(period);
    const text = by[period];
    if (text === undefined || text instanceof Error)
      throw text ?? new Error("nothing for " + period);
    return text;
  };
  return { asked, numbers };
};
const plain = (s: string) => s.replace(/\s/g, " ");

describe("alarms: what he says back before he saves one", () => {
  const offer = async (
    rule: Rule,
    by: Record<string, string | Error>,
    lang: "en" | "de" | "bs" = "en",
    now = TUESDAY
  ) => {
    const d = dashboard(by);
    const watches = createWatches({ file: memory(), now: () => now });
    const { ok, text } = await watches.offer(rule, lang, d.numbers);
    return { ok, text: plain(text), asked: d.asked };
  };
  const MONTH = "2026-11-29 to 2026-12-28";
  const WEEK = "2026-12-22 to 2026-12-28";
  const usual = {
    [MONTH]: summary({ sales: 40, surveys: 400 }),
    [WEEK]: summary({ sales: 9, surveys: 100 }),
  };

  it("says what the figure means, where it is and what he'll check, then asks", async () => {
    const o = await offer(CONVERSION, usual);
    expect(o.ok).toBe(true);
    expect(o.text).toBe(
      "Paid conversion is the share of finished surveys that paid. It's 10% for the last 30 days. I'll check the last 7 days every hour and message you below 3%. Save it?"
    );
  });

  it("says it in German and Bosnian", async () => {
    expect((await offer(CONVERSION, usual, "de")).text).toBe(
      "Bezahlquote ist der Anteil der beendeten Umfragen, nach denen bezahlt wurde. In den letzten 30 Tagen sind es 10 %. Ich prüfe jede Stunde die letzten 7 Tage und melde mich bei weniger als 3 %. Speichern?"
    );
    expect((await offer(CONVERSION, usual, "bs")).text).toBe(
      "Stopa plaćanja je udio završenih anketa nakon kojih je plaćeno. U zadnjih 30 dana je 10%. Provjeravat ću zadnjih 7 dana svaki sat i javiti ti ako padne ispod 3%. Da sačuvam?"
    );
  });

  it("counts this month so far, in one look", async () => {
    const o = await offer(SALES, { "2026-12-01 to 2026-12-29": summary({ sales: 31 }) });
    expect(o.text).toBe(
      "Sales are all payments, big or small. It's 31 so far this month. I'll check this month every hour and message you at 50. Save it?"
    );
    expect(o.asked).toHaveLength(1);
  });

  it("looks at whole days for a day without surveys, and for a day's ad spend", async () => {
    const yesterday = { "2026-12-28 to 2026-12-28": summary({ surveys: 14, spend: 62.4 }) };
    const nobody: Rule = {
      metric: "submissions",
      comparison: "below",
      value: 1,
      window: "yesterday",
    };
    expect((await offer(nobody, yesterday)).text).toBe(
      "Finished surveys are surveys filled in to the end. It was 14 yesterday. I'll check each day once it's over and message you when there are none. Save it?"
    );
    expect((await offer(ADS, yesterday)).text).toBe(
      "Ad spend is what we pay Google Ads. It was €62.40 yesterday. I'll check each day once it's over and message you above €100. Save it?"
    );
  });

  it("says what a rate needs when it's for one day, which may not have it", async () => {
    const day: Rule = { ...CONVERSION, window: "yesterday" };
    const o = await offer(day, { "2026-12-28 to 2026-12-28": summary({ sales: 1, surveys: 10 }) });
    expect(o.text).toBe(
      "Paid conversion is the share of finished surveys that paid. It was 10% yesterday. I'll check each day once it's over and message you below 3%, if at least 20 surveys were finished. Save it?"
    );
  });

  it("says so when it's so already, and has nothing to save", async () => {
    const low = { ...usual, [WEEK]: summary({ sales: 2, surveys: 80 }) };
    expect(await offer(CONVERSION, low)).toMatchObject({
      ok: false,
      text: "That's so already. It's 2.5% for the last 7 days.",
    });
    const busy: Rule = { metric: "visitors", comparison: "above", value: 300, window: "today" };
    const today = {
      "2026-12-28 to 2026-12-28": summary({ visitors: 250 }),
      "2026-12-29 to 2026-12-29": summary({ visitors: 1204 }),
    };
    expect((await offer(busy, today)).text).toBe("That's so already. It's 1,204 so far today.");
  });

  it("doesn't take a day's ad spend that isn't in yet for a low one", async () => {
    const low: Rule = { metric: "ad_spend", comparison: "below", value: 20, window: "yesterday" };
    const o = await offer(low, { "2026-12-28 to 2026-12-28": summary({ spend: 3.1 }) });
    expect(o).toMatchObject({ ok: true, text: expect.stringContaining("message you below €20") });
  });

  it("offers it all the same when the dashboard can't be read, without a figure", async () => {
    const o = await offer(CONVERSION, {});
    expect(o.ok).toBe(true);
    expect(o.text).toBe(
      "Paid conversion is the share of finished surveys that paid. I'll check the last 7 days every hour and message you below 3%. Save it?"
    );
  });
});

describe("alarms: the hourly look", () => {
  const LOW = summary({ sales: 2, surveys: 80 });
  const WEEK = "2026-12-22 to 2026-12-28";
  const HOUR = 3_600_000;
  /** Every look is a new process on the same file, as after a restart. */
  const setup = (alarms: (Rule & typeof ana)[], by: Record<string, string | Error> = {}) => {
    const file = memory();
    let now = TUESDAY;
    const watches = () => createWatches({ file, now: () => now });
    for (const w of alarms) watches().add(w);
    const d = dashboard(by);
    const pushes: string[][] = [];
    const logs: string[] = [];
    const h = {
      file,
      watches,
      by,
      asked: d.asked,
      pushes,
      logs,
      keys: { "Ana Test": "key-a" } as Record<string, string>,
      push: async (...p: string[]) => void pushes.push(p),
      look: (when = now + HOUR) => {
        now = when;
        return watches().look({
          numbers: d.numbers,
          keys: () => h.keys,
          push: (...p) => h.push(...p),
          log: (m) => logs.push(m),
        });
      },
      saved: () => JSON.parse(file.read()) as Record<string, unknown>[],
    };
    return h;
  };

  it.each([
    [{ ...CONVERSION }, WEEK, { sales: 3, surveys: 100 }, { sales: 29, surveys: 1000 }],
    [{ ...ADS }, "2026-12-28 to 2026-12-28", { spend: 100 }, { spend: 100.01 }],
    [{ ...SALES }, "2026-12-01 to 2026-12-29", { sales: 49 }, { sales: 50 }],
  ] as const)("goes off past the number, not before: %j", async (rule, period, before, past) => {
    const h = setup([{ ...rule, ...ana }], { [period]: summary(before) });
    await h.look();
    expect(h.pushes).toEqual([]);
    h.by[period] = summary(past);
    await h.look();
    expect(h.pushes).toHaveLength(1);
  });

  it.each([
    ["today", "2026-12-29 to 2026-12-29", "2026-12-31 to 2026-12-31", "2027-01-01 to 2027-01-01"],
    [
      "yesterday",
      "2026-12-28 to 2026-12-28",
      "2026-12-30 to 2026-12-30",
      "2026-12-31 to 2026-12-31",
    ],
    ["7 days", WEEK, "2026-12-24 to 2026-12-30", "2026-12-25 to 2026-12-31"],
    ["30 days", "2026-11-29 to 2026-12-28", "2026-12-01 to 2026-12-30", "2026-12-02 to 2026-12-31"],
    [
      "this month",
      "2026-12-01 to 2026-12-29",
      "2026-12-01 to 2026-12-31",
      "2027-01-01 to 2027-01-01",
    ],
  ] as const)(
    "%s, and the day before's until eight in the morning",
    async (window, day, night, morning) => {
      const h = setup([{ metric: "visitors", comparison: "above", value: 5, window, ...ana }]);
      await h.look();
      await h.look(at("2026-12-31T23:20:00Z")); // 00:20 in Berlin: December's last hour is in now
      await h.look(at("2027-01-01T06:59:00Z")); // 07:59
      await h.look(at("2027-01-01T07:00:00Z")); // 08:00
      expect(h.asked).toEqual([day, night, night, morning]);
    }
  );

  it("waits a day longer before it calls ad spend low: it comes in late", async () => {
    const low: Rule = { metric: "ad_spend", comparison: "below", value: 20, window: "yesterday" };
    const h = setup([{ ...low, ...ana }]);
    await h.look(at("2026-12-30T10:00:00Z"));
    expect(h.asked).toEqual(["2026-12-28 to 2026-12-28"]);
  });

  it("doesn't go off for the evening before it was asked for", async () => {
    const file = memory();
    const night = at("2026-12-29T23:30:00Z"); // 00:30 on the 30th
    const busy: Rule = { metric: "visitors", comparison: "above", value: 5, window: "today" };
    createWatches({ file, now: () => night }).add({ ...busy, ...ana });
    const d = dashboard({});
    await createWatches({ file, now: () => night + HOUR }).look({
      numbers: d.numbers,
      keys: () => ({}),
      push: async () => {},
      log: () => {},
    });
    expect(d.asked).toEqual([]);
  });

  it("judges no rate on fewer than 20 finished surveys", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: summary({ surveys: 19 }) });
    await h.look();
    expect(h.pushes).toEqual([]);
    h.by[WEEK] = summary({ surveys: 20 });
    await h.look();
    expect(h.pushes[0]![1]).toBe("Paid conversion is 0%");
  });

  it("asks the dashboard once a span, however many alarms there are", async () => {
    const h = setup(
      [
        { ...CONVERSION, ...ana },
        { ...CONVERSION, value: 2, ...ben },
        { ...ADS, window: "7 days", ...ben },
        { ...SALES, ...ana },
      ],
      { [WEEK]: summary({ sales: 9, surveys: 100 }), "2026-12-01 to 2026-12-29": summary() }
    );
    await h.look();
    expect(h.asked).toEqual([WEEK, "2026-12-01 to 2026-12-29"]);
  });

  it("counts a survey that paid twice once, as the dashboard's Payment CVR does", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], {
      [WEEK]: summary({ sales: 4, payers: 2, surveys: 80 }),
    });
    await h.look();
    expect(h.pushes[0]).toEqual([
      "key-a",
      "Paid conversion is 2.5%",
      expect.stringContaining("2 of 80 finished surveys paid"),
    ]);
  });

  it("tells their phone once, with the figures, and then it's over", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: LOW });
    await h.look();
    await h.look();
    await h.look();
    expect(h.pushes).toEqual([
      [
        "key-a",
        "Paid conversion is 2.5%",
        "In the last 7 days, 2 of 80 finished surveys paid. You asked me on 29 December to tell you below 3%. That alarm is done now.",
      ],
    ]);
    expect(h.asked).toHaveLength(1);
    expect(h.watches().mine("Ana Test")).toEqual([]);
    // the file keeps when it happened and with which figures
    expect(h.saved()[0]!.rang).toEqual({
      at: "2026-12-29T11:00:00.000Z",
      since: "2026-12-22",
      until: "2026-12-28",
      value: 2.5,
      payers: 2,
      surveys: 80,
    });
  });

  it.each([
    [{ ...ADS }, { spend: 140.2 }, "Ad spend: €140.20 on 28 December", "above €100"],
    [{ ...SALES }, { sales: 51 }, "Sales: 51 in December", "at 50"],
    [
      { metric: "submissions", comparison: "below", value: 1, window: "yesterday" },
      {},
      "Finished surveys: 0 on 28 December",
      "when there are none",
    ],
    [
      { metric: "cac", comparison: "above", value: 40, window: "30 days" },
      { sales: 2, surveys: 50, spend: 120 },
      "Cost per buyer: €60 in the last 30 days",
      "above €40",
    ],
  ] as const)("names the days it's about: %j", async (rule, has, title, limit) => {
    const h = setup([{ ...rule, ...ana }]);
    for (const p of [
      "2026-12-28 to 2026-12-28",
      "2026-12-01 to 2026-12-29",
      "2026-11-29 to 2026-12-28",
    ])
      h.by[p] = summary(has);
    await h.look();
    expect(h.pushes).toEqual([
      ["key-a", title, `You asked me on 29 December to tell you ${limit}. That alarm is done now.`],
    ]);
  });

  it("comes in the language they asked in", async () => {
    const h = setup(
      [
        { ...CONVERSION, ...ana, lang: "de" as never },
        { ...CONVERSION, ...ana, lang: "bs" as never },
        { ...SALES, ...ana, lang: "bs" as never },
      ],
      { [WEEK]: LOW, "2026-12-01 to 2026-12-29": summary({ sales: 50 }) }
    );
    await h.look();
    expect(h.pushes.map(([, ...words]) => words.map(plain))).toEqual([
      [
        "Bezahlquote: 2,5 %",
        "In den letzten 7 Tagen wurde nach 2 von 80 beendeten Umfragen bezahlt. Du wolltest am 29. Dezember, dass ich mich bei weniger als 3 % melde. Der Alarm ist damit erledigt.",
      ],
      [
        "Stopa plaćanja: 2,5%",
        "U zadnjih 7 dana plaćeno je nakon 2 od 80 završenih anketa. Dogovorili smo 29. decembra da ti javim ako padne ispod 3%. Taj alarm je sada gotov.",
      ],
      [
        "Prodaje: 50 u decembru",
        "Dogovorili smo 29. decembra da ti javim kad bude 50. Taj alarm je sada gotov.",
      ],
    ]);
  });

  it("still tells them when the runner dies between the look and the message, with what he saw", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: LOW });
    const { push } = h;
    h.push = () => new Promise(() => {}); // the process is gone before the push is through
    void h.look();
    await new Promise((r) => setTimeout(r, 5));
    h.push = push;
    h.by[WEEK] = summary({ sales: 9, surveys: 100 });
    await h.look();
    await h.look();
    expect(h.pushes.map((p) => p[1])).toEqual(["Paid conversion is 2.5%"]);
    expect(h.asked).toHaveLength(1);
  });

  it("looks again an hour later when a look fails, and writes that down", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: new Error("brain: HTTP 503") });
    await h.look();
    expect(h.pushes).toEqual([]);
    expect(h.logs).toEqual([expect.stringMatching(/HTTP 503/)]);
    h.by[WEEK] = LOW;
    await h.look();
    expect(h.pushes).toHaveLength(1);
  });

  it("writes it down when the dashboard has no such figure", async () => {
    const h = setup([{ ...ADS, ...ana }], { "2026-12-28 to 2026-12-28": "no figure" });
    await h.look();
    expect(h.pushes).toEqual([]);
    expect(h.logs).toEqual([expect.stringMatching(/no ad_spend .*2026-12-28/)]);
  });

  it("leaves it to the next call when the push fails three hours in a row", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: LOW });
    let tries = 0;
    h.push = async () => {
      tries++;
      throw new Error("Bark: HTTP 500");
    };
    await h.look();
    await h.look();
    expect(h.watches().unheard()).toEqual([]);
    await h.look();
    expect(h.watches().unheard()).toMatchObject([{ who: "Ana Test" }]);
    await h.look();
    expect(tries).toBe(3);
    expect(h.logs.join()).toContain("HTTP 500");
    expect(h.logs.join()).not.toContain("key-a");
    h.watches().told(h.watches().unheard()[0]!.id);
    expect(h.watches().unheard()).toEqual([]);
  });

  it("leaves it to the next call at once for someone without a key", async () => {
    const h = setup([{ ...CONVERSION, ...ben }], { [WEEK]: LOW });
    await h.look();
    expect(h.pushes).toEqual([]);
    expect(h.watches().unheard()).toMatchObject([{ who: "Ben Test" }]);
  });

  it("finds a key by first name too, never somebody else's", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: LOW });
    h.keys = { An: "an", Anabel: "anabel", ana: "first name" };
    await h.look();
    expect(h.pushes.map((p) => p[0])).toEqual(["first name"]);
    const both = setup([{ ...CONVERSION, ...ana }], { [WEEK]: LOW });
    both.keys = { Ana: "another Ana", "Ana Test": "full name" };
    await both.look();
    expect(both.pushes.map((p) => p[0])).toEqual(["full name"]);
  });

  it("keeps what a call saves or ends while he looks", async () => {
    const h = setup([{ ...CONVERSION, ...ana }], { [WEEK]: LOW });
    const looking = h.look();
    h.watches().stop(h.watches().mine("Ana Test"), "en");
    h.watches().add({ ...SALES, ...ben });
    await looking;
    expect(h.pushes).toEqual([]);
    expect(h.saved().map((w) => w.who)).toEqual(["Ben Test"]);
  });

  it.each([
    [
      "en",
      "Ana, the alarm you set on 29 December went off on 30 December, with paid conversion at 2.5% in the last 7 days. That alarm is done now.",
    ],
    [
      "de",
      "Ana, dein Alarm vom 29. Dezember ging am 30. Dezember los: Bezahlquote 2,5 % in den letzten 7 Tagen. Der Alarm ist damit erledigt.",
    ],
    [
      "bs",
      "Ana, tvoj alarm od 29. decembra javio se 30. decembra: stopa plaćanja 2,5% u zadnjih 7 dana. Taj alarm je sada gotov.",
    ],
  ] as const)("says it in a call in two sentences (%s)", async (lang, words) => {
    const h = setup([{ ...CONVERSION, ...ana }], { "2026-12-23 to 2026-12-29": LOW });
    h.keys = {};
    await h.look(at("2026-12-30T10:00:00Z"));
    expect(plain(message(h.watches().unheard()[0]!, lang).call)).toBe(words);
  });
});

describe("alarms: when the runner looks", () => {
  /** Asked every minute, as the runner does, for this many minutes: when it looked. */
  const looksFrom = async (start: string, minutes: number, job = async () => {}) => {
    let now = at(start);
    const looks: string[] = [];
    const tick = hourly(
      async () => {
        looks.push(new Date(now).toISOString().slice(11, 16));
        await job();
      },
      () => now
    );
    for (let i = 0; i < minutes; i++, now += 60_000) await tick().catch(() => {});
    return looks;
  };

  it("once an hour", async () => {
    expect(await looksFrom("2026-12-29T10:40:30Z", 150)).toEqual([
      "10:40",
      "11:00",
      "12:00",
      "13:00",
    ]);
  });

  it("never while the hourly imports run, from minute 41 to 46", async () => {
    expect(await looksFrom("2026-12-29T10:41:00Z", 30)).toEqual(["10:47", "11:00"]);
    expect(await looksFrom("2026-12-29T10:46:59Z", 2)).toEqual(["10:47"]);
  });

  it("not again within the hour when a look goes wrong", async () => {
    const broken = async () => {
      throw new Error("the file can't be read");
    };
    expect(await looksFrom("2026-12-29T10:00:00Z", 90, broken)).toEqual(["10:00", "11:00"]);
  });
});

describe("alarms: a push through Bark", () => {
  it("sends the title and text to the person's key", async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"code":200}'));
    await bark("key-a", "Sales: 50 in December", "That alarm is done now.", send as never);
    const [url, init] = send.mock.calls[0]!;
    expect([url, init.method]).toEqual(["https://api.day.app/push", "POST"]);
    expect(JSON.parse(String(init.body))).toEqual({
      device_key: "key-a",
      title: "Sales: 50 in December",
      body: "That alarm is done now.",
      level: "timeSensitive",
      group: "Jarvis",
    });
  });

  it("fails without giving the key away when Bark refuses it", async () => {
    const refuse = async () =>
      new Response('{"code":500,"message":"no device for [key-a]"}', { status: 500 });
    const err = await bark("key-a", "t", "b", refuse as never).then(
      () => null,
      (e: unknown) => String(e)
    );
    expect(err).toBe("Error: Bark: HTTP 500");
  });
});
