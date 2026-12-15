import { chromium, type Page } from "@playwright/test";
import { PAGE_SCRIPT } from "./page-script";

/**
 * Google Meet in a real Chrome window, driven like a person would: join (signed in when
 * the profile has an account, else as a guest), the drawn tile as the camera, captions on,
 * speech in through the page script's microphone. Google offers no API for a participant
 * that speaks (the Meet Media API was receive-only and shuts on 15 Jan 2027), so every
 * speaking bot does this. Selectors follow Meet's accessible labels, which change far less
 * often than its class names.
 *
 * Chrome runs with fake media devices, so the Mac's camera and microphone are never
 * opened, and with its own profile. It uses the real macOS keychain, not Playwright's mock
 * one, because the Google session that was signed in by hand is encrypted with it.
 */
export interface CaptionBlock {
  id: string;
  speaker: string;
  text: string;
}

export interface MeetPageOptions {
  /** A Meet link, or "new" to start a meeting (the profile must be signed in). */
  url: string;
  botName: string;
  profileDir: string;
  headless?: boolean;
  onCaptions: (blocks: CaptionBlock[], at: number) => void;
  /** A message someone typed in the Meet chat (unverified on a live call). */
  onChat?: (sender: string, text: string) => void;
  log: (message: string) => void;
}

type TileState = "listening" | "thinking" | "speaking" | "paused";
type Jm = {
  play: (d: string, r: number) => number;
  stop: () => void;
  queued: () => number;
  show: (s: TileState, c: { title: string; lines: string[] } | null) => void;
  autoAdmit: (on: boolean) => void;
  dump: () => string | null;
};

const DENIED =
  /denied your request|can't join this video call|cannot join this video call|removed you|been removed|meeting has ended|call has ended/i;

/** The bot's Chrome, the same way every time: its signed-in profile, the real keychain, a fake camera and mic. */
function launch(profileDir: string, headless = false) {
  return chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless,
    viewport: { width: 1280, height: 800 },
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--disable-blink-features=AutomationControlled",
    ],
    ignoreDefaultArgs: ["--enable-automation", "--use-mock-keychain"],
    permissions: ["microphone", "camera"],
  });
}

/**
 * The Google account the bot's Chrome is signed in to, read from Meet's own account button, or
 * null. Google's sign-in cookies aren't reliably on disk (none after a signed-in quit, 15 Dec),
 * so only the browser itself can tell.
 */
export async function signedInAs(profileDir: string): Promise<string | null> {
  const context = await launch(profileDir);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto("https://meet.google.com/landing", { waitUntil: "domcontentloaded" });
    const label = await page
      .locator('[aria-label^="Google Account:"]')
      .first()
      .getAttribute("aria-label", { timeout: 15_000 })
      .catch(() => null);
    return /\(([^()]+@[^()]+)\)/.exec(label ?? "")?.[1] ?? null;
  } finally {
    await context.close();
  }
}

export async function openMeet(o: MeetPageOptions) {
  const context = await launch(o.profileDir, o.headless);
  const page: Page = context.pages()[0] ?? (await context.newPage());
  await page.exposeBinding("__jmEvent", (_source, raw: string) => {
    try {
      const m = JSON.parse(raw) as {
        type?: string;
        blocks?: CaptionBlock[];
        sender?: string;
        text?: string;
      };
      if (m.type === "captions" && Array.isArray(m.blocks)) o.onCaptions(m.blocks, Date.now());
      if (m.type === "chat" && typeof m.text === "string") o.onChat?.(m.sender ?? "", m.text);
    } catch {
      // a malformed message from the page is dropped
    }
  });
  await page.addInitScript(PAGE_SCRIPT);

  const isVisible = (selector: string) =>
    page
      .locator(selector)
      .first()
      .isVisible()
      .catch(() => false);
  const clickIfVisible = async (selector: string) => {
    if (!(await isVisible(selector))) return false;
    await page
      .locator(selector)
      .first()
      .click({ timeout: 3_000 })
      .catch(() => {});
    return true;
  };
  const bodyText = () => page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  return {
    page,
    url: () => page.url(),

    /** Open the meeting and join, waiting to be let in. */
    async join(waitMs = 5 * 60_000): Promise<"joined" | "denied" | "timeout"> {
      await page.goto(o.url === "new" ? "https://meet.google.com/new" : o.url, {
        waitUntil: "domcontentloaded",
      });
      const deadline = Date.now() + waitMs;
      let asked = false;
      while (Date.now() < deadline) {
        if (await isVisible('[aria-label="Leave call"]')) {
          await clickIfVisible('button:has-text("Got it")');
          return "joined";
        }
        if (DENIED.test(await bodyText())) return "denied";
        if (!asked) {
          await clickIfVisible('button:has-text("Continue as guest")');
          const name = page
            .locator('input[aria-label="Your name"], input[placeholder="Your name"]')
            .first();
          if (await name.isVisible().catch(() => false)) await name.fill(o.botName).catch(() => {});
          await clickIfVisible('[aria-label="Turn on camera"]');
          await clickIfVisible('[aria-label="Turn on microphone"]');
          const join = page
            .getByRole("button", { name: /^(Ask to join|Join now|Join anyway)$/ })
            .first();
          if (await join.isVisible().catch(() => false)) {
            await join.click({ timeout: 3_000 }).catch(() => {});
            asked = true;
            o.log("asked to join; waiting to be let in");
          }
        }
        await page.waitForTimeout(1_000);
      }
      return "timeout";
    },

    /** Turn on Meet's captions, which the page script reads. */
    async captionsOn(): Promise<boolean> {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (await isVisible('[aria-label="Turn off captions"]')) return true;
        if (!(await clickIfVisible('[aria-label="Turn on captions"]')))
          await page
            .locator("body")
            .press("c")
            .catch(() => {});
        await page.waitForTimeout(1_000);
      }
      return isVisible('[aria-label="Turn off captions"]');
    },

    /** Post a message in the meeting chat (everyone on the call sees it). */
    async chat(text: string): Promise<void> {
      const box = page.locator('textarea[aria-label*="Send a message"]').first();
      if (!(await box.isVisible().catch(() => false))) {
        await clickIfVisible('[aria-label^="Chat with everyone"]');
        await box.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
      }
      await box.fill(text);
      await box.press("Enter");
    },

    /** Queue 16-bit mono PCM; returns the seconds of speech now queued. */
    async play(pcm: Uint8Array, sampleRate: number): Promise<number> {
      return page.evaluate(([d, r]) => (window as unknown as { __jm: Jm }).__jm.play(d, r), [
        Buffer.from(pcm).toString("base64"),
        sampleRate,
      ] as const);
    },
    async stopAudio(): Promise<void> {
      await page.evaluate(() => (window as unknown as { __jm: Jm }).__jm.stop()).catch(() => {});
    },
    async queuedSeconds(): Promise<number> {
      return page.evaluate(() => (window as unknown as { __jm: Jm }).__jm.queued()).catch(() => 0);
    },
    /** What the bot's camera tile shows. */
    async show(state: TileState, card?: { title: string; lines: string[] }): Promise<void> {
      await page
        .evaluate(([s, c]) => (window as unknown as { __jm: Jm }).__jm.show(s, c), [
          state,
          card ?? null,
        ] as const)
        .catch(() => {});
    },
    /** For test calls the bot hosts: let in whoever knocks. */
    async autoAdmit(on: boolean): Promise<void> {
      await page
        .evaluate((v) => (window as unknown as { __jm: Jm }).__jm.autoAdmit(v), on)
        .catch(() => {});
    },
    async dumpCaptions(): Promise<string | null> {
      return page.evaluate(() => (window as unknown as { __jm: Jm }).__jm.dump()).catch(() => null);
    },
    /** Meet's raise-hand button: up before speaking up, down after. */
    async raiseHand(up: boolean): Promise<void> {
      await clickIfVisible(up ? '[aria-label^="Raise hand"]' : '[aria-label^="Lower hand"]');
    },
    /** A Meet reaction, like a thumbs-up when someone thanks it. */
    async react(emoji: string): Promise<void> {
      if (!(await clickIfVisible('[aria-label^="Send a reaction"]'))) return;
      await clickIfVisible(`[aria-label="${emoji}"], button:has-text("${emoji}")`);
    },
    /** Meet's notice when people from outside the organization join (unverified live). */
    async hasOutsiders(): Promise<boolean> {
      return page
        .evaluate(() =>
          /outside (your|the) organi[sz]ation|\(external\)|\bguest\b/i.test(
            document.body?.innerText ?? ""
          )
        )
        .catch(() => true);
    },
    /** True when the host has muted the bot. */
    async isMuted(): Promise<boolean> {
      return isVisible('[aria-label="Turn on microphone"]');
    },
    async inCall(): Promise<boolean> {
      return isVisible('[aria-label="Leave call"]');
    },
    /** Why the bot is out of the call: removed by the host, the call ended, or dropped. */
    async whyOut(): Promise<"removed" | "ended" | "dropped"> {
      const text = await bodyText();
      if (/removed from (the|this) (meeting|call)/i.test(text)) return "removed";
      if (/(call|meeting) (has )?ended|ended (the call )?for everyone/i.test(text)) return "ended";
      return "dropped";
    },
    /** Meet's Rejoin button, then wait (up to a minute) to be back in. */
    async rejoin(): Promise<boolean> {
      if (!(await clickIfVisible('button:has-text("Rejoin")'))) return false;
      for (let i = 0; i < 60; i++) {
        if (await isVisible('[aria-label="Leave call"]')) return true;
        await page.waitForTimeout(1_000);
      }
      return false;
    },
    async leave(): Promise<void> {
      await clickIfVisible('[aria-label="Leave call"]');
    },
    async close(): Promise<void> {
      await context.close().catch(() => {});
    },
  };
}

export type MeetPage = Awaited<ReturnType<typeof openMeet>>;
