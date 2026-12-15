/**
 * UX review verdicts go to #prod-alerts (14 Dec 2026), beside the daily summary, no longer
 * into the reader's thread in #incoming-surveys. Posted on its own, a verdict has lost the
 * thread that said whose it was, so the post carries a link back to the reader's survey entry.
 */
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "@/__tests__/__fixtures__/msw-server";
import { entryPermalink, postVerdict, verdictWithEntry } from "../../scripts/lib/verdict-post.mjs";

const VERDICT =
  "❗ *Reproduced in production on Desktop Chrome, matched to this reader's 851px screen* — dead control (D1).";
const LINK = "https://example.slack.com/archives/C0JOURNEY/p1700000000000100";
const HOOK = "https://hooks.slack.com/services/T000/B000/test";
const PERMALINK_API = "https://slack.com/api/chat.getPermalink";

describe("a verdict posted to #prod-alerts", () => {
  it("names the reader's survey entry under it, as a link", () => {
    expect(verdictWithEntry(VERDICT, { id: 4112, permalink: LINK })).toBe(
      `${VERDICT}\nUX review · survey submission <${LINK}|#4112>`
    );
  });

  it("still names the entry when Slack gave no link", () => {
    expect(verdictWithEntry(VERDICT, { id: 4112, permalink: null })).toBe(
      `${VERDICT}\nUX review · survey submission #4112`
    );
  });
});

describe("postVerdict", () => {
  it("sends the text to the webhook as JSON, under the daily summary's name, with no link previews", async () => {
    let got: { type: string | null; body: unknown } | null = null;
    server.use(
      http.post(HOOK, async ({ request }) => {
        got = { type: request.headers.get("content-type"), body: await request.json() };
        return new HttpResponse("ok");
      })
    );
    await postVerdict(HOOK, "hello");
    expect(got).toEqual({
      type: "application/json",
      // A preview of the linked survey entry would copy the reader's message into #prod-alerts.
      body: { text: "hello", username: "ux_review", unfurl_links: false, unfurl_media: false },
    });
  });

  it("throws when Slack refuses, so the claim stays open for the next run", async () => {
    server.use(http.post(HOOK, () => new HttpResponse("no_service", { status: 404 })));
    await expect(postVerdict(HOOK, "hello")).rejects.toThrow("404 no_service");
  });
});

describe("entryPermalink", () => {
  it("asks Slack for that message's link, in the channel it was posted in", async () => {
    server.use(
      http.get(PERMALINK_API, ({ request }) => {
        const q = new URL(request.url).searchParams;
        const asked =
          request.headers.get("authorization") === "Bearer xoxb-journey" &&
          q.get("channel") === "C0STORED" &&
          q.get("message_ts") === "1700000000.000100";
        return HttpResponse.json(
          asked
            ? { ok: true, channel: "C0STORED", permalink: LINK }
            : { ok: false, error: "channel_not_found" }
        );
      })
    );
    await expect(
      entryPermalink({ token: "xoxb-journey", channel: "C0STORED", ts: "1700000000.000100" })
    ).resolves.toBe(LINK);
  });

  it("gives null, never throws, when Slack has no link or cannot be reached", async () => {
    // A missing link must not stop the verdict itself from reaching #prod-alerts.
    const ask = () => entryPermalink({ token: "t", channel: "C0STORED", ts: "1.2" });
    server.use(
      http.get(PERMALINK_API, () => HttpResponse.json({ ok: false, error: "message_not_found" }))
    );
    await expect(ask()).resolves.toBeNull();
    server.use(http.get(PERMALINK_API, () => HttpResponse.error()));
    await expect(ask()).resolves.toBeNull();
  });

  it("gives up on a slow Slack instead of holding up the run", async () => {
    server.use(
      http.get(PERMALINK_API, async () => {
        await delay(2000);
        return HttpResponse.json({ ok: true, permalink: LINK });
      })
    );
    const started = Date.now();
    await expect(
      entryPermalink({ token: "t", channel: "C0STORED", ts: "1.2", timeoutMs: 50 })
    ).resolves.toBeNull();
    expect(Date.now() - started).toBeLessThan(1500);
  });
});
