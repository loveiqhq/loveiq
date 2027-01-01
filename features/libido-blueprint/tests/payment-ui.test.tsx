// @vitest-environment jsdom
/**
 * The payment in the browser: the price sheet the paywall opens (owned by ReportStories), the paid
 * state, and the page Stripe returns to. What is sent, where the reader goes, what is recorded, and
 * that every redirect leads only to the reader's own report.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const analytics = vi.hoisted(() => ({
  track: vi.fn(),
  getGaMeasurementContext: vi.fn(() => ({ clientId: "123.456", sessionId: "789", consent: true })),
  trackReportPurchase: vi.fn(),
  gtagQueueSettled: vi.fn(() => Promise.resolve()),
}));
vi.mock("@features/analytics/client", () => analytics);
vi.mock("posthog-js", () => ({
  default: { get_property: vi.fn(() => "anonymous"), get_distinct_id: vi.fn(() => "anon-1") },
}));

import { LIBIDO_RETURN_KEY } from "@features/libido-blueprint/logic/payment";
import {
  LibidoCheckoutStatus,
  STATUS_COPY,
} from "@features/libido-blueprint/ui/LibidoCheckoutStatus";
import { PRICE_SHEET_COPY } from "@features/libido-blueprint/ui/report/PriceSheet";
import LibidoReportStories, { PAID_NOTE } from "@features/libido-blueprint/ui/report/ReportStories";
import { __resetOverlayHistoryForTests } from "@shared/ui/overlay-history";

import { testPayload } from "./reportFixture";

const TOKEN = `Tk_${"q".repeat(29)}`;
const PATH = `/libido-blueprint/report/${TOKEN}`;
const SESSION = "cs_test_a1B2c3D4e5F6g7H8";

const assign = vi.fn();
const replace = vi.fn();
const reload = vi.fn();
const fetchMock = vi.fn();
let originalLocation: Location;
const clock = { now: 1_000_000 };

function setLocation(href: string) {
  const url = new URL(href);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      href: url.href,
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      assign,
      replace,
      reload,
    },
  });
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  );

async function flush() {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

const tracked = (name: string) =>
  analytics.track.mock.calls.filter(([event]) => event === name).map(([, params]) => params);

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset(); // clearAllMocks keeps a mockReturnValue: another test's answer would stay
  window.sessionStorage.clear();
  originalLocation = window.location;
  clock.now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock.now);
  // Reduced motion: the sheet goes at once instead of sliding away.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("fetch", fetchMock);
  document.cookie = "__csrf=csrf-123";
});

afterEach(() => {
  cleanup();
  __resetOverlayHistoryForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

/** The report at its paywall (story 6), the sheet opened from its button. */
async function openSheet() {
  setLocation(`https://staging.loveiq.org${PATH}#6`);
  const user = userEvent.setup();
  render(<LibidoReportStories payload={testPayload("Mia", false)} />);
  await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
  // Past the guard that ignores a tap landing as the sheet rises.
  clock.now += 1_000;
  return user;
}

const cta = () => screen.getByRole("button", { name: /^(Unlock for|Enter your amount)/ });

describe("the price sheet", () => {
  it("opens from the paywall's button with the main report's default menu, EUR 6.99 picked", async () => {
    await openSheet();
    const sheet = screen.getByRole("dialog", { name: /Choose a price that’s fair to you/ });
    expect(sheet).toBeVisible();
    // Never taller than the room above the open cookie banner: its words scroll instead.
    expect(sheet).toHaveClass("max-h-[calc(100%-var(--liq-consent-h,0px)-8px)]");
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);
    expect(radios[0]).toBeChecked();
    expect(screen.getByText("€6.99")).toBeInTheDocument();
    expect(screen.getByText("Most fair")).toBeInTheDocument();
    expect(screen.getByText("€3.99")).toBeInTheDocument();
    expect(screen.getByText("€19.99")).toBeInTheDocument();
    expect(cta()).toHaveAccessibleName("Unlock for €6.99");
    expect(screen.getByText("14-day money-back guarantee.")).toBeVisible();
    // A page's number tells how many reasons came before it: PostHog only.
    expect(analytics.track).toHaveBeenCalledWith("libido_price_sheet_opened", undefined, {
      from: "unlock",
      index: 6,
    });
  });

  it("follows the pick, and an own amount outside the range is never sent", async () => {
    const user = await openSheet();
    await user.click(screen.getByText("Support our research"));
    expect(cta()).toHaveAccessibleName("Unlock for €19.99");
    expect(tracked("libido_price_picked")).toContainEqual({
      price_option: "support",
      amount_cents: 1999,
    });

    const field = screen.getByRole("textbox", { name: "Your own amount in euros" });
    await user.click(field);
    await user.type(field, "0");
    expect(screen.getByText("Your own amount can be from €0.50 to €100.")).toBeInTheDocument();
    expect(cta()).toHaveAccessibleName("Enter your amount");
    await user.click(cta());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tracked("libido_price_amount_invalid")).toEqual([{ reason: "below_min" }]);
    expect(tracked("libido_price_custom_amount")).toContainEqual({
      amount_cents: 0,
      valid: false,
      reason: "below_min",
    });

    await user.clear(field);
    await user.type(field, "12,50");
    expect(cta()).toHaveAccessibleName("Unlock for €12.50");
  });

  it("pays the shown price: the token from the page's own path, the pick, then Stripe", async () => {
    fetchMock.mockReturnValue(json({ state: "redirect", url: "https://checkout.stripe.com/c/x" }));
    const user = await openSheet();
    await user.click(cta());
    await flush();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/stripe/libido-blueprint");
    expect(init.method).toBe("POST");
    expect(init.headers["x-csrf-token"]).toBe("csrf-123");
    expect(JSON.parse(init.body)).toMatchObject({
      token: TOKEN,
      priceOption: "fair",
      amountCents: 699,
      gaClientId: "123.456",
      gaConsent: true,
    });
    // Whoever pays may be the reader's partner: this browser's visits stay their own.
    expect(init.body).not.toMatch(/anon-1|posthog/i);
    expect(window.sessionStorage.getItem(LIBIDO_RETURN_KEY)).toBe(`${PATH}#6`);
    // In place of the sheet's own entry: Back from Stripe meets the paywall once, not twice.
    expect(replace).toHaveBeenCalledWith("https://checkout.stripe.com/c/x");
    expect(tracked("begin_checkout")[0]).toMatchObject({
      plan: "libido_blueprint",
      price_option: "fair",
      amount_cents: 699,
      value: 6.99,
      currency: "EUR",
    });
    expect(tracked("libido_checkout_started")).toEqual([
      { price_option: "fair", amount_cents: 699 },
    ]);
  });

  it("ignores a tap that lands as the sheet rises", async () => {
    setLocation(`https://staging.loveiq.org${PATH}#6`);
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    await user.click(cta());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens the report when it is already paid, reloads on a changed price, and says why a press failed", async () => {
    fetchMock.mockReturnValueOnce(json({ state: "paid" }));
    const user = await openSheet();
    await user.click(cta());
    await flush();
    expect(replace).toHaveBeenCalledWith(`${PATH}?paid=1#6`);

    fetchMock.mockReturnValueOnce(json({ state: "price_changed" }, 409));
    cleanup();
    const again = await openSheet();
    await again.click(cta());
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);

    fetchMock.mockReturnValueOnce(json({ error: "Please try again later." }, 429));
    cleanup();
    const third = await openSheet();
    await third.click(cta());
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent(PRICE_SHEET_COPY.errors.tooMany);
    expect(cta()).toBeEnabled();
    expect(tracked("libido_checkout_failed")).toContainEqual(
      expect.objectContaining({ place: "sheet", reason: "rate_limited", status: 429 })
    );
  });

  it("a failed press is forgotten once the reader picks, types or closes: it was the last try's", async () => {
    fetchMock.mockImplementation(() => json({ error: "Please try again later." }, 429));
    const user = await openSheet();
    const fail = async () => {
      await user.click(cta());
      await flush();
      expect(screen.getByRole("alert")).toHaveTextContent(PRICE_SHEET_COPY.errors.tooMany);
    };
    await fail();
    await user.click(screen.getByText("Support our research"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await fail();
    await user.type(screen.getByRole("textbox"), "1000");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/Your own amount can be from/)).toBeInTheDocument();

    await user.click(screen.getByText("Most fair"));
    await fail();
    await user.keyboard("{Escape}");
    await flush();
    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("another pick, or closing, calls off a press still waiting: no checkout at a price they left", async () => {
    let answer = (_: Response) => {};
    fetchMock.mockImplementation(() => new Promise<Response>((done) => (answer = done)));
    const stripe = async () => {
      answer(await json({ state: "redirect", url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
      await flush();
    };
    const user = await openSheet();
    await user.click(cta());
    expect(screen.getByRole("button", { name: "Unlock for €6.99" })).toBeDisabled();
    await user.click(screen.getByText("If the money is tight"));
    expect(screen.getByRole("button", { name: "Unlock for €3.99" })).toBeEnabled();
    await stripe();

    await user.click(cta());
    await user.keyboard("{Escape}");
    await stripe();
    expect(replace).not.toHaveBeenCalled();
    // Called off by the reader, so nothing failed.
    expect(tracked("libido_checkout_failed")).toEqual([]);

    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    clock.now += 1_000;
    await user.click(screen.getByRole("button", { name: "Unlock for €3.99" }));
    await stripe();
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("never sends or redirects from a page that isn't a report's own path", async () => {
    fetchMock.mockReturnValue(json({ state: "paid" }));
    for (const href of [
      "https://staging.loveiq.org//evil.com",
      "https://staging.loveiq.org/libido-blueprint/report/short",
    ]) {
      setLocation(`${href}#6`);
      const user = userEvent.setup();
      render(<LibidoReportStories payload={testPayload("Mia", false)} />);
      await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
      clock.now += 1_000;
      await user.click(cta());
      await flush();
      expect(screen.getByRole("alert")).toHaveTextContent(PRICE_SHEET_COPY.errors.missing);
      cleanup();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("closes on Escape and says how", async () => {
    const user = await openSheet();
    await user.keyboard("{Escape}");
    await flush();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(tracked("libido_price_sheet_closed")).toEqual([{ via: "escape", price_option: "fair" }]);
  });
});

describe("the paid state", () => {
  it("reads on past the paywall, both ways, and opens past it by its address", async () => {
    setLocation(`https://staging.loveiq.org${PATH}#5`);
    const user = userEvent.setup();
    const { unmount } = render(<LibidoReportStories payload={testPayload("Mia", true)} />);
    // Nothing invites a buyer to unlock what is open.
    expect(screen.getByText("C05-HEAD-REASONS")).toBeInTheDocument();
    expect(screen.queryByText("C05-CLOSE")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next story: What turns you on" }));
    expect(screen.getByText("7 of 16")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("5 of 16")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Go to story 6:/ }));
    expect(screen.getByText("7 of 16")).toBeInTheDocument();
    unmount();
    setLocation(`https://staging.loveiq.org${PATH}#6`);
    render(<LibidoReportStories payload={testPayload("Mia", true)} />);
    expect(screen.getByText("7 of 16")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "C06-BUTTON" })).not.toBeInTheDocument();
  });

  it("back from paying, the report opens past the paywall and says the payment went through", () => {
    setLocation(`https://staging.loveiq.org${PATH}?paid=1#6`);
    const replaceState = vi.spyOn(window.history, "replaceState");
    render(<LibidoReportStories payload={testPayload("Mia", true)} />);
    expect(screen.getByText("7 of 16")).toBeInTheDocument();
    expect(screen.getByText(PAID_NOTE)).toHaveAttribute("role", "status");
    expect(replaceState).toHaveBeenCalledWith(null, "", `${PATH}#6`);
    expect(analytics.track).toHaveBeenCalledWith("libido_report_paid_return", undefined, {
      index: 7,
      of: 16,
    });
    // Which pages a report has, and how many, depends on the reasons it found.
    expect(analytics.track).toHaveBeenCalledWith(
      "libido_report_screen",
      { locked: false },
      expect.objectContaining({ index: 7, of: 16 })
    );
  });

  it("says nothing of a payment while the report is still locked", () => {
    setLocation(`https://staging.loveiq.org${PATH}?paid=1#6`);
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    expect(screen.queryByText(PAID_NOTE)).not.toBeInTheDocument();
  });
});

describe("the page Stripe returns to", () => {
  const copy = () => document.querySelector("[data-status-copy]")?.textContent;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout", "clearTimeout"] });
  });

  async function wait(ms: number) {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
    await flush();
  }

  it("on a paid session reports the purchase once, then opens the report, told it was paid", async () => {
    window.sessionStorage.setItem(LIBIDO_RETURN_KEY, `${PATH}#6`);
    setLocation(`https://staging.loveiq.org/libido-blueprint/checkout?session_id=${SESSION}`);
    const purchase = {
      value: 6.99,
      currency: "EUR",
      transaction_id: SESSION,
      item_name: "Libido Blueprint: your full report",
      isTest: false,
    };
    fetchMock.mockReturnValue(json({ state: "paid", purchase }));
    render(<LibidoCheckoutStatus />);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/stripe/libido-blueprint/status?session_id=${SESSION}`,
      { cache: "no-store" }
    );
    expect(copy()).toContain("Payment complete.");
    expect(analytics.trackReportPurchase).toHaveBeenCalledWith({
      ...purchase,
      journey: "libido_blueprint",
    });
    expect(tracked("libido_checkout_returned")).toEqual([{ via: "success", has_report: true }]);
    expect(tracked("libido_checkout_confirmed")).toHaveLength(1);
    await wait(1_200);
    expect(replace).toHaveBeenCalledWith(`${PATH}?paid=1#6`);
  });

  it("never follows what a tab kept unless it is the reader's own report", async () => {
    // A new answer each time: a response's body can be read once.
    fetchMock.mockImplementation(() =>
      json({
        state: "paid",
        purchase: {
          value: 6.99,
          currency: "EUR",
          transaction_id: SESSION,
          item_name: "x",
          isTest: false,
        },
      })
    );
    for (const kept of [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "/libido-blueprint/report/../../x",
      `${PATH}#//evil.com`,
    ]) {
      window.sessionStorage.setItem(LIBIDO_RETURN_KEY, kept);
      setLocation(`https://staging.loveiq.org/libido-blueprint/checkout?session_id=${SESSION}`);
      render(<LibidoCheckoutStatus />);
      await flush();
      await wait(5_000);
      expect(copy(), kept).toContain(STATUS_COPY.completeElsewhere.trim());
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      cleanup();
    }
    expect(replace).not.toHaveBeenCalled();
  });

  it("takes a cancelled checkout back to the report, or says nothing was charged", async () => {
    window.sessionStorage.setItem(LIBIDO_RETURN_KEY, `${PATH}#6`);
    setLocation("https://staging.loveiq.org/libido-blueprint/checkout?cancelled=1");
    render(<LibidoCheckoutStatus />);
    await flush();
    expect(replace).toHaveBeenCalledWith(`${PATH}#6`);
    expect(tracked("libido_checkout_returned")).toEqual([{ via: "cancel", has_report: true }]);
    cleanup();

    replace.mockClear();
    window.sessionStorage.setItem(LIBIDO_RETURN_KEY, "//evil.com");
    render(<LibidoCheckoutStatus />);
    await flush();
    expect(replace).not.toHaveBeenCalled();
    expect(copy()).toBe(STATUS_COPY.cancelled);
  });

  it("waits on a payment still settling, and says when one failed, with the way back", async () => {
    window.sessionStorage.setItem(LIBIDO_RETURN_KEY, `${PATH}#6`);
    setLocation(`https://staging.loveiq.org/libido-blueprint/checkout?session_id=${SESSION}`);
    fetchMock
      .mockReturnValueOnce(json({ state: "processing" }))
      .mockReturnValueOnce(json({ state: "failed" }));
    render(<LibidoCheckoutStatus />);
    await flush();
    expect(copy()).toBe(STATUS_COPY.received);
    await wait(2_000);
    expect(copy()).toBe(STATUS_COPY.failed);
    expect(screen.getByRole("link", { name: STATUS_COPY.back })).toHaveAttribute(
      "href",
      `${PATH}#6`
    );
    expect(tracked("libido_checkout_failed")).toEqual([{ place: "status", reason: "failed" }]);
    expect(analytics.trackReportPurchase).not.toHaveBeenCalled();
  });

  it("asks nothing without a session, or with one that isn't Stripe's", async () => {
    for (const href of [
      "https://staging.loveiq.org/libido-blueprint/checkout",
      "https://staging.loveiq.org/libido-blueprint/checkout?session_id=cs_live_%3Cscript%3E",
    ]) {
      setLocation(href);
      render(<LibidoCheckoutStatus />);
      await flush();
      expect(copy()).toBe(STATUS_COPY.missing);
      cleanup();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks three times before saying it couldn't check", async () => {
    setLocation(`https://staging.loveiq.org/libido-blueprint/checkout?session_id=${SESSION}`);
    fetchMock.mockImplementation(() => json({ error: "Unable to check payment." }, 500));
    render(<LibidoCheckoutStatus />);
    await flush();
    await wait(2_000);
    await wait(2_000);
    expect(copy()).toBe(STATUS_COPY.error);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
