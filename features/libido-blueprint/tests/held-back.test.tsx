// @vitest-environment jsdom
/**
 * The page behind the eight answers of "What held you back?" (U6): /libido-blueprint/report/<token>/why.
 * Loading it keeps nothing (mail scanners open every link); its script sends the answer, the reader can
 * change it, and the last one counts. The tapped answer comes in a cookie, never in the address
 * (proxy.ts, tested in shared/auth/tests/proxy.test.ts).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  on: vi.fn(() => true),
  byToken: vi.fn<(token: string) => Promise<unknown>>(),
  /** The answer in our database. */
  kept: null as string | null,
}));
/** The browser's cookies for this page. */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  }),
}));
vi.mock("@features/libido-blueprint/server/store", async (real) => ({
  ...(await real<object>()),
  libidoBlueprintEnabled: store.on,
  responseByToken: store.byToken,
  heldBackAnswer: async () => store.kept,
  saveHeldBack: async (_id: string, answer: string) => void (store.kept = answer),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: async () => true }));
vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf" }));
vi.mock("@shared/consent/browser", () => ({ recordTest: vi.fn() }));

import { POST } from "@/app/api/libido-blueprint/request/route";
import WhyPage, { metadata } from "@/app/libido-blueprint/report/[token]/why/page";
import { track } from "@features/analytics/client";
import { HELD_BACK } from "@features/libido-blueprint/logic/heldBack";
import { HELD_BACK_COPY } from "@features/libido-blueprint/ui/LibidoHeldBack";
import { recordTest } from "@shared/consent/browser";

const TOKEN = "B".repeat(32);
const REPORT = `/libido-blueprint/report/${TOKEN}`;
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

const page = () => WhyPage({ params: Promise.resolve({ token: TOKEN }) });
/** The page as a browser opens it: from the email with the answer tapped there, or once more. */
async function open(tapped?: string) {
  cleanup();
  window.history.replaceState(null, "", `${REPORT}/why?utm_source=email`);
  if (tapped) jar.set("lb_answer", tapped);
  render(await page());
  await act(async () => {});
}
/** Our server, and the browser with the cookie it answers. */
async function server(url: string, init: RequestInit) {
  const res = await POST(new Request(`https://appliedpsychometrics.org${url}`, init));
  if (res.headers.getSetCookie().some((c) => c.startsWith(`lb_answer=; Path=${REPORT}/why;`)))
    jar.delete("lb_answer");
  return res;
}
/** What was sent, in order. */
const answers = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)).answer);
const says = () => screen.getByRole("status").textContent;
const thanksFor = (r: keyof typeof HELD_BACK) =>
  HELD_BACK_COPY.thanks + HELD_BACK_COPY.saved(HELD_BACK[r]);
const select = () => screen.getByRole<HTMLSelectElement>("combobox");
const ok = () => new Response("{}", { status: 200 });

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  store.kept = null;
  store.on.mockReturnValue(true);
  store.byToken.mockResolvedValue({ id: "r1", unlocked_at: null });
  fetchMock.mockImplementation(async () => ok());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/libido-blueprint/report/<token>/why", () => {
  it("isn't there while the test is off, or for a link we don't know", async () => {
    store.on.mockReturnValue(false);
    await expect(page()).rejects.toThrow("404");
    expect(store.byToken).not.toHaveBeenCalled();
    store.on.mockReturnValue(true);
    store.byToken.mockResolvedValue(null);
    await expect(page()).rejects.toThrow("404");
  });

  it("stays out of search results, and its link out of what other sites hear", () => {
    expect(metadata).toMatchObject({ robots: { index: false }, referrer: "no-referrer" });
    // The tab's name shows on a shared screen.
    expect(String(metadata.title)).not.toMatch(/libido|sex|desire/i);
  });

  it("keeps nothing by being loaded: only its script sends the answer", async () => {
    jar.set("lb_answer", "privacy");
    await page();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.kept).toBeNull();
  });

  it("sends the answer tapped in the email once, and says when it's kept", async () => {
    let arrive!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    await open("privacy");
    expect(says()).toBe(HELD_BACK_COPY.saving);
    await act(async () => arrive(ok()));
    expect(says()).toBe(thanksFor("privacy"));
    expect(select()).toHaveAccessibleName(HELD_BACK_COPY.wrong);
    expect(select()).toHaveDisplayValue(HELD_BACK_COPY.another);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/libido-blueprint/request");
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf");
    expect(JSON.parse(String(init.body))).toEqual({
      token: TOKEN,
      kind: "held_back",
      answer: "privacy",
    });
  });

  it("is recorded like the report, and Google and Clarity never get what was answered", async () => {
    await open("result_off");
    expect(recordTest).toHaveBeenCalled();
    expect(vi.mocked(track).mock.calls).toEqual([
      ["libido_held_back", undefined, { reason: "result_off" }],
    ]);
    // Clarity records none of its words, as with the report (DPIA §8.9).
    expect(screen.getByRole("main")).toHaveAttribute("data-clarity-mask", "true");
    // Both read the address, whenever they start.
    await userEvent.selectOptions(select(), "privacy");
    expect(window.location.href).not.toMatch(/result_off|privacy/);
  });

  it.each([undefined, "constructor", "<b>"])(
    "asks when there is no answer of ours (%s)",
    async (r) => {
      await open(r);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(says()).toBe(HELD_BACK_COPY.ask);
      expect(select()).toHaveAccessibleName(HELD_BACK_COPY.label);
      expect([...select().options].slice(1).map((o) => o.text)).toEqual(Object.values(HELD_BACK));
      await userEvent.selectOptions(select(), "time_commitment");
      expect(answers()).toEqual(["time_commitment"]);
      expect(says()).toBe(thanksFor("time_commitment"));
    }
  );

  it("keeps the last answer, however slow an earlier one is", async () => {
    const arrive: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise((resolve) => arrive.push(resolve)));
    await open("privacy");
    await userEvent.selectOptions(select(), "too_expensive");
    // Not sent beside the first: arriving earlier, it would lose to it.
    expect(answers()).toEqual(["privacy"]);
    await act(async () => arrive[0]!(new Response("", { status: 500 })));
    expect(answers()).toEqual(["privacy", "too_expensive"]);
    // The first one's failure is no news: the answer that counts is still on its way.
    expect(says()).toBe(HELD_BACK_COPY.saving);
    await act(async () => arrive[1]!(ok()));
    expect(says()).toBe(thanksFor("too_expensive"));
  });

  it("loaded again, shows the answer we have and never puts the first one back over it", async () => {
    fetchMock.mockImplementation(server);
    await open("privacy");
    expect(says()).toBe(thanksFor("privacy"));
    let arrive!: () => void;
    const underWay = new Promise<void>((resolve) => (arrive = resolve));
    fetchMock.mockImplementationOnce(async (...sent) => underWay.then(() => server(...sent)));
    await userEvent.selectOptions(select(), "too_expensive");
    // Loaded again before the change has reached us, and after.
    await open();
    expect(says()).toBe(thanksFor("privacy"));
    await act(async () => arrive());
    await open();
    expect(says()).toBe(thanksFor("too_expensive"));
    expect(answers()).toEqual(["privacy", "too_expensive"]);
    expect(track).toHaveBeenCalledTimes(2);
    // Another answer tapped in the email counts again.
    await open("other");
    expect(says()).toBe(thanksFor("other"));
    expect(store.kept).toBe("other");
  });

  it("loaded again, sends the tap that didn't reach us", async () => {
    fetchMock.mockImplementation(server).mockRejectedValueOnce(new TypeError("offline"));
    await open("other");
    expect(says()).toBe(HELD_BACK_COPY.failed);
    await open();
    expect(answers()).toEqual(["other", "other"]);
    expect(says()).toBe(thanksFor("other"));
    expect(store.kept).toBe("other");
  });

  it("says when it couldn't be kept, and tries again", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await open("other");
    expect(says()).toBe(HELD_BACK_COPY.failed);
    await userEvent.click(screen.getByRole("button", { name: HELD_BACK_COPY.retry }));
    expect(answers()).toEqual(["other", "other"]);
    expect(says()).toBe(thanksFor("other"));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stands above the cookie banner, which most readers of an email still have to answer", async () => {
    await open("privacy");
    // The body keeps the banner's height free below (app/globals.css).
    expect(screen.getByRole("main")).toHaveClass("min-h-[calc(100dvh-var(--liq-consent-h,0px))]");
  });

  it("leads back to the report, and to its prices while it is locked", async () => {
    const links = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    await open("other");
    expect(links()).toEqual([`${REPORT}#unlock`, REPORT]);
    expect(document.body.textContent).toContain("from €0.50");
    cleanup();
    store.byToken.mockResolvedValue({ id: "r1", unlocked_at: "2026-12-29T19:00:00Z" });
    await open("other");
    expect(links()).toEqual([REPORT]);
    expect(document.body.textContent).not.toContain("€");
  });
});
