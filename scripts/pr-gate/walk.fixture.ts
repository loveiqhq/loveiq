/**
 * PR gate, the walking lane: what each browser test passes on its way, beside what it checks itself.
 * walk.mjs makes the tests of the checkout take `test` from here instead of from Playwright.
 *
 * LOOK, in every mode: ten times a second the page is looked at, and what is wrong in two looks in a row is
 * noted. walk.mjs reports what was not there before the pull request.
 * TWICE, in the mode of that name: a tap becomes a double tap whenever another control comes to lie under
 * the finger within 350 ms. Where a page guards against that, its test still passes.
 */
import { test as plain } from "@playwright/test";

export * from "@playwright/test";

type Page = typeof window & { __gateNote: (key: string, text: string) => void };

/** Runs in the page, so it can use nothing from outside itself. */
function look(phone: boolean) {
  if (window.top !== window) return;
  const CONTROLS = "button, a[href], input, select, textarea, [role=button], [role=checkbox]";
  const TYPED =
    "input:not([type=checkbox], [type=radio], [type=range], [type=hidden]), select, textarea";
  let last = new Map<string, string>();
  let looks = 0;
  let wide: [number, number] = [0, 0];

  const shows = (el: Element) =>
    !el.closest("[inert], [aria-hidden=true]") &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const nameOf = (el: Element) => {
    const said = el.getAttribute("aria-label") || (el as HTMLElement).innerText;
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

  setInterval(() => {
    if (!document.body) return;
    const now = new Map<string, string>();
    const at = location.pathname.replace(/^\/report\/[^/]+/, "/report/…");
    const note = (kind: string, el: Element | null, text: string) =>
      now.set([kind, at, el ? `${el.tagName} ${nameOf(el)}` : ""].join(" | "), `On ${at}, ${text}`);

    const banner = document.querySelector("[data-consent-banner]")?.getBoundingClientRect();
    const edge = banner?.height ? banner.top : Infinity;
    for (const el of document.querySelectorAll(CONTROLS)) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || box.top >= innerHeight || box.bottom <= 0) continue;
      if (el.closest("[data-consent-banner]") || !shows(el)) continue;
      if (box.bottom > edge + 1 && room(el) < box.bottom - edge - 1)
        note(
          "covered",
          el,
          `the cookie banner covers "${nameOf(el)}" and no scrolling brings it out`
        );
      const style = getComputedStyle(el);
      const filled =
        style.backgroundImage !== "none" || !/, 0\)$|transparent/.test(style.backgroundColor);
      if (el.matches("button, [role=button]") && nameOf(el).length > 3 && box.height < 24 && filled)
        note("flat", el, `the button "${nameOf(el)}" is only ${Math.round(box.height)}px high`);
      if (!el.matches(TYPED)) continue;
      if (phone && parseFloat(style.fontSize) < 16)
        note("zoom", el, `iPhones zoom in on the field "${nameOf(el)}": its text is under 16px`);
      const field = el as HTMLInputElement;
      if (
        !pen ||
        !/decimal|numeric/.test(field.inputMode + (field.type === "number" ? "numeric" : ""))
      )
        continue;
      pen.font = style.font;
      const space = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const shown = field.value || field.placeholder;
      if (pen.measureText(shown).width > space + 1)
        note("cut", el, `the field "${nameOf(el)}" is too narrow for "${shown}"`);
    }
    // A sheet an ordinary phone would show whole, opened so that not one of its buttons is in view.
    for (const sheet of document.querySelectorAll("[role=dialog], dialog[open]")) {
      const box = sheet.getBoundingClientRect();
      if (!shows(sheet) || !box.height || sheet.closest("[data-consent-dialog]")) continue;
      const floor = Math.min(box.bottom, edge, innerHeight) + 1;
      const ends = [...sheet.querySelectorAll("button, a[href]")]
        .filter((el) => shows(el) && nameOf(el).length > 3 && !/^close/i.test(nameOf(el)))
        .map((el) => el.getBoundingClientRect().bottom);
      if (ends.length && Math.min(...ends) > floor && Math.min(...ends) - box.top < 640)
        note("hidden", sheet, `"${nameOf(sheet)}" opens with none of its buttons in view`);
    }
    // Twice a second, because it makes the browser lay out the page again.
    if (looks++ % 5 === 0) wide = [wide[1], tooWide()];
    if (Math.min(...wide) > 1) note("wide", null, `the page is ${wide[1]}px wider than the screen`);

    for (const [key, text] of now) if (last.has(key)) void (window as Page).__gateNote(key, text);
    last = now;
  }, 100);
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
    async ({ context, isMobile }, use, info) => {
      const notes = new Map<string, string>();
      await context.exposeFunction(
        "__gateNote",
        (key: string, text: string) => void notes.set(key, text)
      );
      await context.addInitScript(look, isMobile);
      if (process.env.PR_GATE_MODE === "twice") await context.addInitScript(twice);
      await use();
      for (const [type, description] of notes)
        info.annotations.push({ type: `gate ${type}`, description });
    },
    { auto: true },
  ],
});
