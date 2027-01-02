/**
 * PR gate, the walking lane: what each browser test passes on its way, beside what it checks itself.
 * walk.mjs makes the tests of the checkout take `test` from here instead of from Playwright.
 *
 * LOOK, in every mode: ten times a second and before every click or key the page is looked at, and what is wrong is
 * noted once it stands still. walk.mjs reports what was not there before the pull request.
 * TWICE, in the mode of that name: a tap becomes a double tap whenever another control comes to lie under
 * the finger within 350 ms. Where a page guards against that, its test still passes.
 */
import { test as plain, type Locator, type Page } from "@playwright/test";

export * from "@playwright/test";

type Seen = typeof window & {
  __gateNote: (key: string, text: string) => void;
  __gateLook?: () => void;
};

/** Runs in the page, so it can use nothing from outside itself. */
function look(phone: boolean) {
  if (window.top !== window) return;
  const CONTROLS = "button, a[href], input, select, textarea, [role=button], [role=checkbox]";
  const TYPED =
    "input:not([type=checkbox], [type=radio], [type=range], [type=hidden]), select, textarea";
  const SHEET = "[role=dialog], dialog[open]";
  const BANNER = "[data-consent-banner]";
  let last = new Map<string, string>();
  let looks = 0;
  let wide: [number, number] = [0, 0];

  const shows = (el: Element) =>
    !el.closest("[inert], [aria-hidden=true]") &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const nameOf = (el: Element) => {
    const label = document.getElementById(el.getAttribute("aria-labelledby") ?? "");
    const heading = el.matches(SHEET) ? el.querySelector("h1, h2, h3") : null;
    const said = el.ariaLabel || ((label ?? heading ?? el) as HTMLElement).innerText;
    return (said || el.getAttribute("placeholder") || el.getAttribute("name") || el.tagName)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 50);
  };
  /** How far scrolling can still move this up. What is pinned to the screen moves only inside itself. */
  const room = (el: Element) => {
    let left = 0;
    for (
      let up: Element | null = el;
      up && up !== document.documentElement;
      up = up.parentElement
    ) {
      const style = getComputedStyle(up);
      if (/auto|scroll/.test(style.overflowY))
        left += up.scrollHeight - up.clientHeight - up.scrollTop;
      const pinned = style.position === "sticky" && style.bottom !== "auto";
      if (style.position === "fixed" || pinned) return left;
    }
    return left + document.documentElement.scrollHeight - innerHeight - scrollY;
  };
  /** Would a finger reach it if the banner were gone? Not when a menu or a sheet lies over it, too. */
  const nextUnderBanner = (el: Element, box: DOMRect, edge: number) => {
    const y = (Math.max(box.top, edge) + Math.min(box.bottom, innerHeight)) / 2;
    const first = document
      .elementsFromPoint(box.left + box.width / 2, y)
      .find((hit) => !hit.closest(BANNER));
    return !!first && el.contains(first);
  };
  /** How far the page reaches past the screen, as e2e/fixtures/page-width.ts measures it. */
  const tooWide = () => {
    const both = [document.documentElement, document.body];
    const saved = both.map((el) => el.style.getPropertyValue("overflow-x"));
    for (const el of both) el.style.setProperty("overflow-x", "visible", "important");
    const width = Math.max(...both.map((el) => el.scrollWidth));
    both.forEach((el, i) => {
      if (saved[i]) el.style.setProperty("overflow-x", saved[i]);
      else el.style.removeProperty("overflow-x");
    });
    return width - document.documentElement.clientWidth;
  };
  const pen = document.createElement("canvas").getContext("2d");

  const glance = () => {
    if (document.readyState !== "complete") return;
    const now = new Map<string, string>();
    const at = location.pathname.replace(/^\/report\/[^/]+/, "/report/…");
    /** What is wrong, and where it stood: noted once it stands still. Numbers count up, so none is in a key. */
    const note = (kind: string, el: Element, text: string) => {
      const { top, left, height } = el.getBoundingClientRect();
      const key = [kind, at, `${el.tagName} ${nameOf(el)}`].join(" | ").replace(/\d+/g, "#");
      const place = [top, left, height].map(Math.round).join();
      if (last.get(key) === place) void (window as Seen).__gateNote(key, `On ${at}, ${text}`);
      now.set(key, place);
    };

    const banner = document.querySelector(BANNER)?.getBoundingClientRect();
    const edge = banner?.height ? banner.top : Infinity;
    for (const el of document.querySelectorAll(CONTROLS)) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || box.top >= innerHeight || box.bottom <= 0) continue;
      if (el.closest(BANNER) || !shows(el)) continue;
      const under = box.bottom - edge - 1;
      if (under > 0 && room(el) < under && nextUnderBanner(el, box, edge)) {
        const sheet = el.closest(SHEET);
        const inside = sheet ? ` of "${nameOf(sheet)}"` : "";
        note(
          "covered",
          sheet ?? el,
          `the cookie banner covers "${nameOf(el)}"${inside} and no scrolling brings it out`
        );
      }
      const style = getComputedStyle(el);
      const filled =
        style.backgroundImage !== "none" || !/, 0\)$|transparent/.test(style.backgroundColor);
      if (el.matches("button, [role=button]") && nameOf(el).length > 3 && box.height < 24 && filled)
        note("flat", el, `the button "${nameOf(el)}" is only ${Math.round(box.height)}px high`);
      if (!el.matches(TYPED)) continue;
      if (phone && parseFloat(style.fontSize) < 16)
        note("zoom", el, `iPhones zoom in on the field "${nameOf(el)}": its text is under 16px`);
      const field = el as HTMLInputElement;
      if (!pen || !(field.type === "number" || /decimal|numeric/.test(field.inputMode))) continue;
      pen.font = style.font;
      const space = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const shown = field.value || field.placeholder;
      if (pen.measureText(shown).width > space + 1)
        note("cut", el, `the field "${nameOf(el)}" is too narrow for "${shown}"`);
    }

    // A sheet an ordinary phone would show whole, opened so that not one of its buttons is in view.
    for (const sheet of document.querySelectorAll(SHEET)) {
      const box = sheet.getBoundingClientRect();
      if (!shows(sheet) || !box.height || sheet.closest("[data-consent-dialog]")) continue;
      const floor = Math.min(box.bottom, edge, innerHeight) + 1;
      const ends = [...sheet.querySelectorAll("button, a[href]")]
        .filter((el) => shows(el) && nameOf(el).length > 3 && !/^close/i.test(nameOf(el)))
        .map((el) => el.getBoundingClientRect().bottom);
      // Only once it is on screen: a sheet waits below the edge before it slides in.
      const open = innerHeight - box.top > 120;
      if (open && ends.length && Math.min(...ends) > floor && Math.min(...ends) - box.top < 640)
        note("hidden", sheet, `"${nameOf(sheet)}" opens with none of its buttons in view`);
    }

    // Twice a second, because it makes the browser lay out the page again.
    if (looks++ % 5 === 0) wide = [wide[1], tooWide()];
    if (Math.min(...wide) > 1)
      note("wide", document.documentElement, `the page is ${wide[1]}px wider than the screen`);
    last = now;
  };
  setInterval(glance, 100);
  (window as Seen).__gateLook = glance;
}

/** Runs in the page, too: waits until what moves has stopped, and looks. */
async function calmLook() {
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const moving = () =>
    document
      .getAnimations()
      .some(
        (a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity
      );
  for (let n = 0; n < 12 && moving(); n++) await pause(50);
  (window as Seen).__gateLook?.();
  await pause(30);
  (window as Seen).__gateLook?.();
}

/** A test acts within milliseconds of what it waited for, so the page is also looked at before it does. */
function lookFirst(page: Page) {
  // Not every test lets a look end: some stop the page's clock. What fails here fails in the test itself.
  const look = (of: Page, until?: Locator) =>
    Promise.race([
      (async () => {
        await until?.waitFor({ timeout: 2_000 });
        await of.evaluate(calmLook);
      })().catch(() => {}),
      new Promise((done) => setTimeout(done, 3_000)),
    ]);

  const keys = page.keyboard.press.bind(page.keyboard);
  page.keyboard.press = async (...args) => {
    await look(page);
    return keys(...args);
  };
  const back = page.goBack.bind(page);
  page.goBack = async (...args) => {
    await look(page);
    return back(...args);
  };

  const locator = Object.getPrototypeOf(page.locator("html"));
  if (locator.looksFirst) return;
  locator.looksFirst = true;
  for (const name of ["click", "tap", "check", "fill", "press"]) {
    const act = locator[name];
    locator[name] = async function (this: Locator, ...args: unknown[]) {
      await look(this.page(), this);
      return act.apply(this, args);
    };
  }
}

/** Runs in the page, too. */
function twice() {
  const CONTROLS = "a[href], button, input, label, summary, [role=button]";
  const alike = (a: Element, b: Element) =>
    a === b ||
    (a.tagName === b.tagName && a.textContent === b.textContent && a.ariaLabel === b.ariaLabel);
  const onTap = (event: MouseEvent) => {
    const first = (event.target as Element).closest?.(CONTROLS);
    if (!event.isTrusted || !event.detail || !first) return;
    const began = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - began > 350) return clearInterval(timer);
      const next = document.elementFromPoint(event.clientX, event.clientY)?.closest(CONTROLS);
      if (!next || alike(first, next)) return;
      clearInterval(timer);
      (next as HTMLElement).click();
    }, 50);
  };
  document.addEventListener("click", onTap, true);
}

export const test = plain.extend<{ walked: void }>({
  walked: [
    async ({ context, page, isMobile }, use, info) => {
      const notes = new Map<string, string>();
      await context.exposeFunction(
        "__gateNote",
        (key: string, text: string) => void notes.set(key, text)
      );
      await context.addInitScript(look, isMobile);
      lookFirst(page);
      if (process.env.PR_GATE_MODE === "twice") await context.addInitScript(twice);
      await use();
      for (const [type, description] of notes)
        info.annotations.push({ type: `gate ${type}`, description });
    },
    { auto: true },
  ],
});
