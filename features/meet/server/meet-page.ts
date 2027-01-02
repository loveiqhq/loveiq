import { chromium, type Browser, type Page } from "@playwright/test";
import { photograph, type SitePage } from "./site-page";
import { othersBy, ownLines, stayButton } from "./calls";
import { outsideLabel, PAGE_SCRIPT } from "./page-script";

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
  /** Faint room noise under its voice: the self-test speaker, so Meet hears a real-sounding mic. */
  roomNoise?: boolean;
  /** Gets every sound Meet plays (16 kHz mono, 16 bit), for his own ears (ears.ts). Never stored. */
  onSound?: (pcm: Buffer) => void;
  /** The face's page code (face.ts): drawn on the tile instead of the orb. */
  face?: string;
  /** A test's recording (webm, a piece every 2 s): what it hears of the others, or what it says. */
  tape?: { of: "ears" | "voice"; write: (piece: Buffer, reel: number) => void };
  onCaptions: (blocks: CaptionBlock[], at: number) => void;
  /** A message someone typed in the Meet chat (unverified on a live call). */
  onChat?: (sender: string, text: string) => void;
  /** Meet's own "<name> joined" notice. */
  onJoined?: (name: string) => void;
  log: (message: string) => void;
}

type TileState = "listening" | "thinking" | "speaking" | "paused";
type Jm = {
  play: (d: string, r: number) => number;
  stop: () => void;
  queued: () => number;
  show: (s: TileState, c: { title: string; lines: string[]; image?: string } | null) => void;
  feel: (name: string, holdSeconds: number | null) => void;
  clearCard: () => void;
  accent: (name: string | null) => void;
  snapshot: () => string | null;
  autoAdmit: (on: boolean) => void;
  dump: () => string | null;
  voice: () => { quietMs: number; speakingMs: number; peak: number } | null;
  offRecord: (on: boolean) => void;
  tag: (text: string, seconds: number | null) => void;
};

const DENIED =
  /denied your request|can't join this video call|cannot join this video call|removed you|been removed|meeting has ended|call has ended/i;

/** The bot's Chrome, the same way every time: its signed-in profile, the real keychain, a fake camera and mic. */
function launch(profileDir: string, headless = false) {
  return chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless,
    viewport: { width: 1280, height: 800 },
    // Chrome's own sandbox on (Playwright turns it off by default, with a warning bar on screen)
    chromiumSandbox: true,
    args: [
      "--use-fake-device-for-media-stream",
      // never --use-fake-ui-for-media-stream: it also answers screen sharing with Chrome's own test
      // screen (a green pie with a timer), never the board; camera and mic are granted below
      "--autoplay-policy=no-user-gesture-required",
      "--disable-blink-features=AutomationControlled",
      // Sharing: when Meet asks what to share, Chrome picks the bot's own board tab by its title
      // instead of showing its picker (the board shows only a picture of the draft).
      "--auto-select-tab-capture-source-by-title=Jarvis Board",
      // no "Restore pages?" bubble after a test call was stopped
      "--hide-crash-restore-bubble",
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

/** Meet's own "Check your meeting language" prompt (seen live, 20 Dec). */
const languageCheck = (page: Page) =>
  page
    .locator('[role="dialog"], [role="alertdialog"], dialog')
    .filter({ hasText: "Check your meeting language" })
    .first();

export async function openMeet(o: MeetPageOptions) {
  const context = await launch(o.profileDir, o.headless);
  const page: Page = context.pages()[0] ?? (await context.newPage());
  let leftByHand = false;
  const own = ownLines();
  const heardChat = (sender: string, text: string) => {
    if (!own.has(text)) o.onChat?.(sender, text);
  };
  /** Meet's label for someone from outside, as last read. */
  let outside = "";
  await page.exposeBinding("__jmEvent", (_source, raw: string) => {
    try {
      const m = JSON.parse(raw) as {
        type?: string;
        blocks?: CaptionBlock[];
        sender?: string;
        text?: string;
        ok?: boolean;
        error?: string;
      };
      if (m.type === "face") o.log(m.ok ? "face drawn" : "face failed, orb instead: " + m.error);
      if (m.type === "captions" && Array.isArray(m.blocks)) o.onCaptions(m.blocks, Date.now());
      if (m.type === "chat" && typeof m.text === "string") heardChat(m.sender ?? "", m.text);
      if (m.type === "left") leftByHand = true;
    } catch {
      // a malformed message from the page is dropped
    }
  });
  await page.addInitScript(`window.__jmName = ${JSON.stringify(o.botName)};`);
  if (o.roomNoise) await page.addInitScript("window.__jmNoise = true;");
  const { tape } = o;
  if (tape) {
    await page.exposeBinding("__jmReel", (_source, reel: number, piece: string) =>
      tape.write(Buffer.from(piece, "base64"), reel)
    );
    await page.addInitScript(`window.__jmTape = "${tape.of}";`);
  }
  const { onSound } = o;
  if (onSound)
    await page.exposeBinding("__jmEars", (_source, pcm: string) =>
      onSound(Buffer.from(pcm, "base64"))
    );
  if (o.face) await page.addInitScript(o.face);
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
  // Meet's chat: an embedded Google Chat frame (16 Dec) whose box is a contenteditable textbox,
  // or, where continuous chat is off, Meet's own "In-call messages" box.
  const chatFrame = () => page.frames().find((f) => f.url().includes("chat.google.com"));
  const visibleChatBox = async () => {
    const inFrame = chatFrame()?.locator('[role="textbox"][contenteditable="true"]').first();
    if (inFrame && (await inFrame.isVisible().catch(() => false))) return inFrame;
    const own = page
      .locator(
        'textarea[aria-label*="message" i], [contenteditable="true"][aria-label*="message" i]'
      )
      .first();
    return (await own.isVisible().catch(() => false)) ? own : null;
  };
  /**
   * The chat button toggles and shows no state, so it is pressed only while no chat box shows:
   * pressed with the panel open, it shut it, and every second message failed (19 Dec). A new
   * meeting's cards ("Your meeting's ready", Gemini) took the first click, so they close first.
   */
  const openChatPanel = async () => {
    for (let press = 0; press < 3 && !(await visibleChatBox()); press++) {
      for (const card of ["Your meeting's ready", "Gemini is available"]) {
        const close = page
          .locator('[role="dialog"]', { hasText: card })
          .getByRole("button", { name: /^close$/i })
          .first();
        if (await close.isVisible().catch(() => false))
          await close.click({ timeout: 2_000 }).catch(() => {});
      }
      await clickIfVisible('[aria-label^="Chat with everyone"]');
      // pressed again while it slides in, it shut: 4 of 35 calls lost their hello (22 Dec)
      for (let i = 0; i < 8 && !(await visibleChatBox()); i++) await page.waitForTimeout(250);
    }
  };
  const bodyText = () => page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  /** Drafts are drawn here: its own signed-out browser, never the bot's signed-in profile. */
  let renderer: Browser | null = null;
  /** A second browser, signed out of everything: drafts and our own pages are drawn in it. */
  const signedOut = async () =>
    (renderer ??= await chromium.launch({
      channel: "chrome",
      headless: true,
      chromiumSandbox: true,
    }));
  // Meet's chat is an embedded Google Chat frame now (16 Dec): its messages are read there, every
  // 1.5 s. What is already there in the first 6 s after the frame appears counts as history and is
  // never answered.
  const seenChat = new Set<string>();
  let chatFrameAt = 0;
  // Who joins: Meet says "<name> joined" in its live region (16 Dec); each notice is passed on once.
  let lastLive = new Set<string>();
  const joinWatch = setInterval(() => {
    void page
      .evaluate(() =>
        [...document.querySelectorAll("[aria-live]")].map((el) =>
          (el as HTMLElement).innerText.trim()
        )
      )
      .then((texts) => {
        const now = new Set(texts);
        for (const s of now) {
          // someone from outside joins as "Ana (outside LoveIQ)" (23 Dec): the caller takes that off
          const m = /^(.+) joined$/.exec(s);
          if (m && !lastLive.has(s)) o.onJoined?.(m[1]!);
        }
        lastLive = now;
      })
      .catch(() => {});
  }, 1_000);
  const chatReader = setInterval(() => {
    const f = page.frames().find((x) => x.url().includes("chat.google.com"));
    if (!f) return;
    if (!chatFrameAt) chatFrameAt = Date.now();
    const history = Date.now() - chatFrameAt < 6_000;
    void f
      .evaluate(() => {
        let sender = "";
        return [
          ...document.querySelectorAll(
            '[data-is-message="true"][data-message-id], [jsname="bgckF"][id*="/"]'
          ),
        ].flatMap((el) => {
          if (el.getAttribute("data-is-message") === "true") {
            const shown = (el as HTMLElement).innerText.trim();
            sender = shown === "You" ? "You" : (el.getAttribute("data-name") ?? shown);
            return [];
          }
          return [
            {
              id: el.id.split("/")[0] ?? el.id,
              sender,
              text: (el as HTMLElement).innerText.trim(),
            },
          ];
        });
      })
      .then((items) => {
        for (const m of items) {
          if (!m.text || seenChat.has(m.id)) continue;
          seenChat.add(m.id);
          if (!history) heardChat(m.sender, m.text);
        }
      })
      .catch(() => {});
  }, 1_500);
  /** The tab Meet shares: it only ever shows a picture of the draft. */
  let boardTab: Page | null = null;
  /** Where the call is, for getting back in: "new" only names it once it's open. */
  let callUrl = "";
  /** He is going: a way back in still under way ends (review, 25 Dec). */
  let leaving = false;
  /** What his tile said, for the page that loads after a drop. */
  let shown: TileState = "listening";
  let offRec = false;

  return {
    page,
    url: () => page.url(),

    /** Open the meeting and join, waiting to be let in. */
    async join(
      waitMs = 5 * 60_000,
      url = o.url === "new" ? "https://meet.google.com/new" : o.url
    ): Promise<"joined" | "denied" | "timeout" | "signed_out"> {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const deadline = Date.now() + waitMs;
      let asked = false;
      let askedAt = 0;
      while (Date.now() < deadline && !leaving) {
        // still on the join page 20 s after asking, a join button on screen: a tip covered it (16 Dec)
        if (
          asked &&
          Date.now() - askedAt > 20_000 &&
          (await isVisible('button:has-text("Join here too"), button:has-text("Join now")'))
        )
          asked = false;
        if (await isVisible('[aria-label="Leave call"]')) {
          await clickIfVisible('button:has-text("Got it")');
          callUrl = page.url();
          return "joined";
        }
        const text = await bodyText();
        // no network: Meet shows its own page for that, and stays on it once there is one again (25 Dec)
        if (/^\s*You are offline\b/.test(text)) {
          await page.waitForTimeout(3_000);
          await page.goto(url, { waitUntil: "domcontentloaded" }).catch(() => {});
          asked = false;
          continue;
        }
        const refused = DENIED.exec(text);
        if (refused) {
          o.log(`join refused by Meet: "${refused[0]}"`);
          return "denied";
        }
        // signed out: Meet asks for a name as it does a guest's. An anonymous "Jarvis (AI)" would knock
        // on the call and its notes and guest checks would be wrong, so it stops and says so (20 Dec)
        if (
          await isVisible(
            'button:has-text("Continue as guest"), input[aria-label="Your name"], input[placeholder="Your name"]'
          )
        ) {
          o.log("join: Meet asks for a name, so the bot's Google sign-in is gone");
          return "signed_out";
        }
        if (!asked) {
          await clickIfVisible('[aria-label="Turn on camera"]');
          await clickIfVisible('[aria-label="Turn on microphone"]');
          // Already in this call on another device: Meet offers "Join here too" (never "Switch here").
          // It hides under "Other ways to join", behind a "Switch the call here" tip.
          if (await isVisible('button:has-text("Other ways to join")')) {
            await clickIfVisible('button:has-text("Got it")');
            await clickIfVisible('button:has-text("Other ways to join")');
            await page.waitForTimeout(700);
          }
          await clickIfVisible('button:has-text("Got it")');
          const hereTooAt = await page
            .evaluate(() =>
              [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].findIndex(
                (b) => {
                  const r = b.getBoundingClientRect(); // offsetParent is null in Meet's fixed panels
                  return /Join here too\s*$/.test(b.innerText || "") && r.width > 0 && r.height > 0;
                }
              )
            )
            .catch(() => -1);
          const hereToo =
            hereTooAt >= 0 &&
            (await page
              .locator('button,[role="button"]')
              .nth(hereTooAt)
              .click({ timeout: 3_000 })
              .then(() => true)
              .catch(() => false));
          if (hereToo) {
            asked = true;
            askedAt = Date.now();
            o.log("joining as a second device");
            await page.waitForTimeout(1_000);
            continue;
          }
          const join = page
            // "Join here too" when this account is already in the call; never "Switch here", which moves it
            .getByRole("button", {
              // the name can start with an icon's text: "add_to_queueJoin here too"
              name: /^(Ask to join|Join now|Join anyway)$|Join here too$/,
            })
            // a hidden copy of the same button sits in a menu: take the one on screen
            .filter({ visible: true })
            .first();
          if (await join.isVisible().catch(() => false)) {
            await join.click({ timeout: 3_000 }).catch(() => {});
            asked = true;
            askedAt = Date.now();
            o.log("asked to join; waiting to be let in");
          }
        }
        await page.waitForTimeout(1_000);
      }
      const buttons = await page
        .evaluate(() =>
          [...document.querySelectorAll('button,[role="button"]')]
            .map((b) => (b.getAttribute("aria-label") || (b as HTMLElement).innerText || "").trim())
            .filter(Boolean)
            .slice(0, 25)
        )
        .catch(() => [] as string[]);
      const hereTooInfo = await page
        .getByText("Join here too")
        .evaluateAll((els) =>
          els.map((e) => {
            const r = e.getBoundingClientRect();
            const b = e.closest('button,[role="button"]');
            return `${e.tagName}/${b?.tagName ?? "-"} role=${b?.getAttribute("role") ?? "-"} aria-disabled=${b?.getAttribute("aria-disabled") ?? "-"} ${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.x)},${Math.round(r.y)}`;
          })
        )
        .catch((err: unknown) => [String(err).slice(0, 120)]);
      o.log("join here too elements: " + hereTooInfo.join(" ; "));
      await page.screenshot({ path: "/tmp/jarvis-meet-join-timeout.png" }).catch(() => {});
      o.log(
        "join timed out; buttons: " +
          buttons.join(" | ") +
          " ; page: " +
          (await bodyText()).slice(0, 200).replace(/\s+/g, " ")
      );
      return "timeout";
    },

    /**
     * Meet's live-caption language, for the bot's own view (20 Dec). Meet keeps it for the account from
     * call to call, so every call sets its own. The captions bar names the language in use; when that
     * isn't `want`, More options > Settings > Captions > "Meeting language" picks it by its code
     * (`li[data-value="de-DE"]`, as a live probe found the list) and Settings closes again. True once
     * Meet shows `want`.
     */
    /** The titles of Meet's dialogs open on the page (Settings aside), to log what a real call shows. */
    async dialogs(): Promise<string[]> {
      return page
        .locator('[role="dialog"], [role="alertdialog"]')
        .evaluateAll((els) =>
          els
            .filter((e) => (e as HTMLElement).offsetParent !== null)
            .map((e) => ((e as HTMLElement).innerText || "").trim().split("\n")[0]!.slice(0, 80))
            .filter((t) => t && !/^settings$/i.test(t) && !/^[a-z_]+$/.test(t))
        )
        .catch(() => []);
    },
    /**
     * Meet asks whoever has been alone in a call for an hour whether they're still there, on a dialog
     * with a two-minute countdown, then ends the call (24 Dec). Presses the button that stays and
     * returns the ones it saw.
     */
    async stay(): Promise<string[]> {
      const buttons = page
        .locator('[role="dialog"], [role="alertdialog"]')
        .filter({ hasText: /\d:\d\d/, visible: true })
        .last()
        .getByRole("button");
      const names = await buttons.allInnerTexts().catch(() => [] as string[]);
      const stays = stayButton(names);
      if (stays >= 0)
        await buttons
          .nth(stays)
          .click({ timeout: 3_000 })
          .catch(() => {});
      return names;
    },
    /** The language Meet's check hears ("we detect you're speaking German") while its prompt is open. */
    async languageNudge(): Promise<string | null> {
      const box = languageCheck(page);
      // visible only: Meet keeps the closed prompt in the page
      if (!(await box.isVisible().catch(() => false))) return null;
      const text = await box.innerText({ timeout: 2_000 }).catch(() => "");
      return /speaking (\p{L}+)/u.exec(text)?.[1] ?? null;
    },
    /** Close that prompt (Jarvis switches through the captions settings itself); true once it's gone. */
    async dismissLanguageNudge(): Promise<boolean> {
      const box = languageCheck(page);
      const open = () => box.isVisible().catch(() => false);
      for (const close of [
        () => box.getByRole("button", { name: "Ignore" }).click({ timeout: 2_000 }),
        () =>
          page
            .getByRole("button", { name: "Ignore", exact: true })
            .first()
            .click({ timeout: 2_000 }),
        () => page.keyboard.press("Escape"),
      ]) {
        if (!(await open())) return true;
        await close().catch(() => {});
        await page.waitForTimeout(300);
      }
      return !(await open());
    },
    async captionLanguage(want: { code: string; label: string }): Promise<boolean> {
      const inBar = () =>
        page
          .locator('[role="combobox"][aria-label="Meeting language"]')
          .first()
          .innerText({ timeout: 2_000 })
          .then((t) => t.replace(/^\s*language\s*/, "").trim())
          .catch(() => "");
      if ((await inBar()) === want.label) return true;
      const settings = page.locator('[role="dialog"][aria-label="Settings"]:visible');
      const select = settings
        .locator('[role="combobox"]')
        .filter({ hasText: "Meeting language" })
        .first();
      const list = page.locator('ul[role="listbox"][aria-label="Meeting language"]:visible');
      let shown = "";
      try {
        if (!(await settings.count())) {
          await page.locator('button[aria-label="More options"]').first().click({ timeout: 3_000 });
          await page
            .locator('[role="menuitem"]:has-text("Settings")')
            .first()
            .click({ timeout: 3_000 });
        }
        await settings.locator('[role="tab"][aria-label="Captions"]').click({ timeout: 5_000 });
        // the drop-down can miss a click while the tab settles: click until its list shows
        await page.waitForTimeout(1_000);
        for (let i = 0; i < 3 && !(await list.count()); i++) {
          await select.click({ timeout: 3_000 });
          await list
            .first()
            .waitFor({ timeout: 2_000 })
            .catch(() => {});
        }
        // the list opens scrolled to the current pick; the click scrolls to the option first
        await list
          .first()
          .locator(`li[role="option"][data-value="${want.code}"]`)
          .click({ timeout: 3_000 });
        await page.waitForTimeout(800);
        shown = (
          (await select.innerText({ timeout: 2_000 })).trim().split("\n").pop() ?? ""
        ).trim();
      } catch (err) {
        o.log("caption language: " + String(err).split("\n")[0]!.slice(0, 200));
        // a menu left open by a failed step
        await page.keyboard.press("Escape").catch(() => {});
      }
      // close Settings whatever happened: Escape shuts an open list, then the dialog's own button
      if (await list.count().catch(() => 0)) await page.keyboard.press("Escape").catch(() => {});
      for (let i = 0; i < 3 && (await settings.count().catch(() => 0)); i++) {
        await settings
          .locator('button[aria-label="Close dialog"]')
          .first()
          .click({ timeout: 2_000 })
          .catch(() => page.keyboard.press("Escape").catch(() => {}));
        await page.waitForTimeout(600);
      }
      const ok = shown === want.label || (await inBar()) === want.label;
      if (!ok)
        o.log(`caption language: wanted ${want.label}, Meet shows "${shown || (await inBar())}"`);
      return ok;
    },

    /** Meet's captions are on when their area is on the page, spoken or not. */
    captionsShown: (): Promise<boolean> =>
      page
        .evaluate(() => !!document.querySelector('[role="region"][aria-label*="aption" i]'))
        .catch(() => false),

    /** Turn on Meet's captions, which the page script reads. */
    async captionsOn(): Promise<boolean> {
      // Meet renames the button now and then ("Turn on captions", "Captions and translation"), so
      // click one that says "turn on", else use Meet's own shortcut, "c", on the call page.
      const labels = () =>
        page
          .evaluate(() =>
            [...document.querySelectorAll('button,[role="button"]')]
              .map((b) => b.getAttribute("aria-label") ?? "")
              .filter((l) => /caption/i.test(l))
          )
          .catch(() => [] as string[]);
      for (let attempt = 0; attempt < 6; attempt++) {
        // Gemini notes on: Meet holds every joiner on "This video call is being transcribed. Gemini
        // is taking notes." until they click Join now (16 Dec); the call page sits behind it.
        if (
          await clickIfVisible(
            ':is([role="dialog"], [role="alertdialog"]):has-text("taking notes") button:has-text("Join now"), :is([role="dialog"], [role="alertdialog"]):has-text("transcribed") button:has-text("Join now")'
          )
        )
          o.log("accepted Meet's transcription notice (Gemini notes)");
        if (await this.captionsShown()) return true;
        const on = (await labels()).find((l) => /turn on captions|show captions/i.test(l));
        if (on)
          await page
            .locator(`[aria-label="${on.replace(/"/g, '\\"')}"]`)
            .first()
            .click({ timeout: 3_000 })
            .catch(() => {});
        else
          await page
            .locator("body")
            .press("c")
            .catch(() => {});
        await page.waitForTimeout(1_500);
      }
      if (await this.captionsShown()) return true;
      o.log("captions buttons seen: " + ((await labels()).join(" | ") || "none"));
      return false;
    },

    /** Post a message in the meeting chat (everyone on the call sees it). */
    async chat(text: string): Promise<void> {
      let box = await visibleChatBox();
      if (!box) {
        await openChatPanel();
        box = await visibleChatBox();
      }
      if (!box) {
        // e.g. the host turned off "Let participants send messages" (16 Dec): say why, fast
        const seen = await page
          .evaluate(() => ({
            inputs: [
              ...document.querySelectorAll(
                'textarea, [contenteditable="true"], [role="textbox"], input[type="text"]'
              ),
            ]
              .map((el) => el.tagName + "|" + (el.getAttribute("aria-label") ?? ""))
              .join(" ;; "),
            dialogs: [...document.querySelectorAll('[role="dialog"]')]
              .map((d) => d.getAttribute("aria-label") || (d.textContent ?? "").slice(0, 30))
              .join(" ;; "),
            panel: (document.querySelector("aside")?.textContent ?? "")
              .replace(/\s+/g, " ")
              .slice(0, 120),
          }))
          .catch(() => null);
        // the boxes first: logs keep only the start of an error
        throw new Error(
          `chat box not found | inputs: ${seen?.inputs} | dialogs: ${seen?.dialogs} | panel: ${seen?.panel}`
        );
      }
      await box.click({ timeout: 3_000 }).catch(() => {});
      await box.fill(text, { timeout: 5_000 });
      own.add(text);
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
    /** How long since anyone else on the call made a sound; null: it has heard nobody yet. */
    async othersVoice(): Promise<{ quietMs: number; speakingMs: number; peak: number } | null> {
      return page
        .evaluate(() => (window as unknown as { __jm: Jm }).__jm.voice())
        .catch(() => null);
    },
    /** What the bot's camera tile shows. */
    async show(
      state: TileState,
      card?: { title: string; lines: string[]; image?: string }
    ): Promise<void> {
      shown = state;
      await page
        .evaluate(([s, c]) => (window as unknown as { __jm: Jm }).__jm.show(s, c), [
          state,
          card ?? null,
        ] as const)
        .catch(() => {});
    },
    /** "Off the record" in a corner of its tile while it takes no notes (20 Dec). */
    async offRecord(on: boolean): Promise<void> {
      offRec = on;
      await page
        .evaluate((v) => (window as unknown as { __jm: Jm }).__jm.offRecord(v), on)
        .catch(() => {});
    },
    /** A small line on its tile for a while: where a number came from (20 Dec). */
    async tag(text: string, seconds?: number): Promise<void> {
      await page
        .evaluate(([t, s]) => (window as unknown as { __jm: Jm }).__jm.tag(t, s), [
          text,
          seconds ?? null,
        ] as const)
        .catch(() => {});
    },
    /** Any card (a chart, evidence) off the tile at once: a guest joined. */
    async clearCard(): Promise<void> {
      await page
        .evaluate(() => (window as unknown as { __jm: Jm }).__jm.clearCard())
        .catch(() => {});
    },
    /** A feeling on the face (face.ts), for holdSeconds or until the next one. */
    async feel(name: string, holdSeconds?: number): Promise<void> {
      await page
        .evaluate(([n, h]) => (window as unknown as { __jm: Jm }).__jm.feel(n, h), [
          name,
          holdSeconds ?? null,
        ] as const)
        .catch(() => {});
    },
    /** One gesture on the face (soft-nod, tilt…); none named: the face picks one while it speaks. */
    async accent(name?: string): Promise<void> {
      await page
        .evaluate((n) => (window as unknown as { __jm: Jm }).__jm.accent(n), name ?? null)
        .catch(() => {});
    },
    /** The bot's own tile as Meet gets it (a JPEG data URL), for live checks. */
    async tileImage(): Promise<string | null> {
      return page
        .evaluate(() => (window as unknown as { __jm: Jm }).__jm.snapshot())
        .catch(() => null);
    },
    /**
     * Put a page on the board, the tab Meet shares (Chrome picks it by its title, "Jarvis Board"):
     * the page is drawn in the separate signed-out renderer and only its picture goes on the board,
     * so nothing a model wrote ever runs in the bot's signed-in profile. Meet stays in front.
     */
    async board(html: string): Promise<void> {
      // A draft is model output, and the model reads records anyone could have written into: it is
      // drawn in a separate signed-out browser with scripts off and the network shut except Google
      // Fonts, so a page can neither run code nor reach the bot's Google session.
      const ctx = await (
        await signedOut()
      ).newContext({
        viewport: { width: 1280, height: 720 },
        javaScriptEnabled: false,
      });
      try {
        await ctx.route("**/*", (route) =>
          /^(data:|about:|https:\/\/fonts\.(googleapis|gstatic)\.com\/)/.test(route.request().url())
            ? route.continue()
            : route.abort()
        );
        const tab = await ctx.newPage();
        await tab.setContent(html, { waitUntil: "load", timeout: 15_000 }).catch(() => {});
        await tab.waitForTimeout(300);
        const png = (await tab.screenshot({ type: "png" })).toString("base64");
        boardTab ??= await page.context().newPage();
        await boardTab.setViewportSize({ width: 1280, height: 720 });
        await boardTab.setContent(
          // eslint-disable-next-line no-secrets/no-secrets -- page markup, not a secret
          `<!doctype html><html><head><title>Jarvis Board</title></head><body style="margin:0;background:#fff"><img alt="" style="display:block;width:1280px;height:720px" src="data:image/png;base64,${png}"></body></html>`
        );
      } finally {
        await ctx.close().catch(() => {});
        await page.bringToFront().catch(() => {});
      }
    },
    /** Pictures of a live page of ours, for the board ("show me the paywall", 24 Dec). */
    photo: async (p: SitePage, stagingSession?: string) =>
      photograph(await signedOut(), p, stagingSession),

    /** True while Meet shows the bot presenting. Its own button says so all through a share and not
     *  after it (25 Dec); the page's text won't do: a caption "you're presenting" is in it too. */
    presenting: (): Promise<boolean> =>
      isVisible(
        '[aria-label^="You are presenting"], [aria-label^="Stop presenting"], [aria-label^="Stop sharing"]'
      ),
    /** Share the board in the call; true once Meet shows it presenting. */
    async present(): Promise<boolean> {
      // on screen already: the board just changed there, and Meet has no share button now (25 Dec live)
      if (await this.presenting()) return true;
      const share =
        '[aria-label="Share screen"], [aria-label^="Share screen"], [aria-label^="Present now"], button:has-text("Share screen"), button:has-text("Present now")';
      await clickIfVisible('button:has-text("Got it")');
      if (!(await clickIfVisible(share))) {
        const labels = await page
          .evaluate(() =>
            [...document.querySelectorAll('button,[role="button"]')]
              .map((b) => b.getAttribute("aria-label") ?? "")
              .filter((l) => /present|share/i.test(l))
          )
          .catch(() => [] as string[]);
        o.log("present: no share button; buttons: " + labels.join(" | "));
        return false;
      }
      const failed =
        ':is([role="dialog"], [role="alertdialog"]):has-text("share your screen") button:has-text("OK")';
      let retried = false;
      for (let i = 0; i < 20; i++) {
        await page.waitForTimeout(500);
        // a share that failed to start ("Can't share your screen", 15 Dec): closed, tried once more
        if (!retried && (await clickIfVisible(failed))) {
          retried = true;
          await page.waitForTimeout(500);
          await clickIfVisible(share);
          continue;
        }
        // an older Meet asks what to present first
        await clickIfVisible(
          '[role="menuitem"]:has-text("A tab"), [role="menuitem"]:has-text("Your entire screen"), [role="menuitem"]:has-text("A window")'
        );
        await clickIfVisible('button:has-text("Share screen")');
        if (await this.presenting()) {
          // Meet moves the call into picture-in-picture while sharing; the captions it listens to
          // stay in this tab only if the call comes back here.
          for (let j = 0; j < 6; j++) {
            if (
              await clickIfVisible(
                ':is(button, a, [role="button"]):has-text("Bring the call back here")'
              )
            )
              break;
            await page.waitForTimeout(500);
          }
          await page.bringToFront().catch(() => {});
          return true;
        }
      }
      await clickIfVisible(failed);
      o.log(
        "present: Meet did not show it presenting; page: " +
          (await bodyText()).slice(0, 200).replace(/\s+/g, " ")
      );
      return false;
    },
    /** Stop sharing; true once Meet no longer shows it presenting. A Meet tip ("Got it") over the
     *  button is closed first: one hid it in the 15 Dec test. */
    async stopPresenting(): Promise<boolean> {
      for (let i = 0; i < 3; i++) {
        await clickIfVisible('button:has-text("Got it")');
        await clickIfVisible(
          '[aria-label^="Stop presenting"], button:has-text("Stop presenting"), [aria-label^="Stop sharing"], button:has-text("Stop sharing")'
        );
        await page.waitForTimeout(700);
        if (!(await this.presenting())) return true;
      }
      o.log("stop presenting: Meet still shows it presenting");
      return false;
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
    /** A picture of the shared screen (base64 JPEG, at most 1280 wide), or null when nobody presents.
     *  Only while someone presents, so a camera tile is never sent anywhere. */
    async screen(): Promise<string | null> {
      return page
        .evaluate(() => {
          // Meet's own label ("Marcus (Presenting)", "Marcus is presenting"), outside the captions:
          // someone saying "presenting" must never send a camera tile anywhere (15 Dec)
          const caps = document.querySelector(
            '[role="region"][aria-label*="aption"]'
          ) as HTMLElement | null;
          const all = document.body?.innerText ?? "";
          const ui = caps?.innerText ? all.replace(caps.innerText, "") : all;
          if (!/\(\s*(?:you,)?\s*presenting\b|\bis presenting\b/i.test(ui)) return null;
          const v = [...document.querySelectorAll("video")]
            .filter((x) => x.videoWidth > 0 && !x.paused)
            .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
          if (!v) return null;
          const scale = Math.min(1, 1280 / v.videoWidth);
          const c = document.createElement("canvas");
          c.width = Math.round(v.videoWidth * scale);
          c.height = Math.round(v.videoHeight * scale);
          c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
          return c.toDataURL("image/jpeg", 0.7).split(",")[1] ?? null;
        })
        .catch(() => null);
    },
    /** One participant's camera picture, found by the name on their tile (base64 JPEG, at most 640
     *  wide), or null when the camera is off. Only to greet someone who just joined. */
    async tile(name: string): Promise<string | null> {
      return page
        .evaluate((who) => {
          const tiles = [...document.querySelectorAll("[data-participant-id]")].filter((el) => {
            const t = (el as HTMLElement).innerText || "";
            return t.includes(who) && !/presentation|presenting/i.test(t);
          });
          for (const t of tiles) {
            const v = [...t.querySelectorAll("video")].find((x) => x.videoWidth > 0 && !x.paused);
            if (!v) continue;
            const scale = Math.min(1, 640 / v.videoWidth);
            const c = document.createElement("canvas");
            c.width = Math.round(v.videoWidth * scale);
            c.height = Math.round(v.videoHeight * scale);
            c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
            return c.toDataURL("image/jpeg", 0.7).split(",")[1] ?? null;
          }
          return null;
        }, name)
        .catch(() => null);
    },
    /** Whether Meet shows someone from outside in the call (seen live on 23 Dec). */
    async hasOutsiders(): Promise<boolean> {
      return page
        .evaluate(() => {
          // Meet's own notices and labels, not what people say (review, 20 Dec): the visible text
          // outside the captions and the chat, read node by node, so nobody can say Meet's notice
          // away by repeating its words ("guest checkout" in a caption no longer counts either). The
          // open People panel marks who waits outside like who is in: they can't hear it yet (23 Dec)
          const skip = Array.from(
            document.querySelectorAll(
              '[role="region"][aria-label*="aption" i], [data-message-id], [role="region"][aria-label="Waiting to be admitted"]'
            )
          );
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          const parts: string[] = [];
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement;
            if (!el || skip.some((s) => s.contains(el))) continue;
            if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
            parts.push(n.nodeValue ?? "");
          }
          return parts.join("\n");
        })
        .then((labels) => {
          const label = outsideLabel(labels);
          // which label it was, once: on 22 Dec nobody could tell why it refused
          // only what Meet adds to the name: "(outside LoveIQ)"
          if (label && label !== outside)
            o.log(`someone from outside: Meet shows "${/\([^)]*\)/.exec(label)?.[0] ?? label}"`);
          outside = label;
          return !!label;
        })
        .catch(() => true);
    },
    outsideLabel: () => outside.slice(0, 60),
    /** True when the host has muted the bot. */
    async isMuted(): Promise<boolean> {
      return isVisible('[aria-label="Turn on microphone"]');
    },
    /** How many others are in the call; null when it can't tell. */
    async others(): Promise<number | null> {
      return page
        .evaluate(() =>
          [...document.querySelectorAll("[data-participant-id]")].map((el) => ({
            id: el.getAttribute("data-participant-id"),
            // Meet's drawing tools are on a shared screen only (seen 25 Dec)
            screen: !!el.querySelector('[aria-label="Annotation tools"]'),
          }))
        )
        .then(othersBy, () => null);
    },
    async inCall(): Promise<boolean> {
      return isVisible('[aria-label="Leave call"]');
    },
    /** Why the bot is out of the call: closed at its window, removed by the host, the call ended, or dropped. */
    async whyOut(): Promise<"left" | "removed" | "ended" | "dropped"> {
      if (leftByHand || page.isClosed()) return "left";
      const text = await bodyText();
      if (/removed from (the|this) (meeting|call)/i.test(text)) return "removed";
      if (/(call|meeting) (has )?ended|ended (the call )?for everyone/i.test(text)) return "ended";
      return "dropped";
    },
    /** Back into the call it dropped out of, as it was, trying for a minute. It joins again from the
     *  start: Meet's Rejoin button only leads to the join page, where it then sat (25 Dec). */
    async rejoin(): Promise<boolean> {
      const until = Date.now() + 60_000;
      while (Date.now() < until && !page.isClosed() && !leaving) {
        // no network, so the page doesn't load: the next try may (nor may an error end the program, 22 Dec)
        const got = await this.join(until - Date.now(), callUrl).catch(() => null);
        if (leaving) await this.leave();
        else if (got === "joined") {
          await this.show(shown);
          await this.offRecord(offRec);
          await this.captionsOn();
          await openChatPanel().catch(() => {});
        }
        if (got) return got === "joined" && !leaving;
        await page.waitForTimeout(5_000).catch(() => {});
      }
      return false;
    },
    async leave(): Promise<void> {
      leaving = true;
      await clickIfVisible('[aria-label="Leave call"]');
    },
    /** Open Meet's chat panel, so its Google Chat frame loads and its messages can be read. */
    async openChat(): Promise<void> {
      await openChatPanel();
    },
    async close(): Promise<void> {
      clearInterval(chatReader);
      clearInterval(joinWatch);
      await renderer?.close().catch(() => {});
      await context.close().catch(() => {});
    },
  };
}

export type MeetPage = Awaited<ReturnType<typeof openMeet>>;
