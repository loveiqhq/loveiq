/**
 * Runs inside a captured production page (Playwright page.evaluate). Self-contained on purpose:
 * Playwright sends this function's source text, so it must not use imports or outer variables.
 *
 * Turns the live DOM into static markup for a Claude Design artboard (.dc.html):
 * - no scripts or handlers; form state (typed values, ticks, choices) copied into attributes;
 * - every image, font and background becomes an @@ASSET:<url>@@ placeholder (capture.mjs swaps in
 *   files under the canvas's project/assets/), and marked video/iframe/canvas boxes become
 *   @@SHOT:<id>@@ stills;
 * - vh units are pinned to the capture viewport through --pm-vh, so a tall artboard keeps the
 *   phone's or the desktop's proportions;
 * - <html> and <body> become two wrappers (.pm-html, .pm-body) carrying their classes; capture.mjs
 *   gives every html/body selector a .pm-html/.pm-body twin, so those rules still apply.
 */
export function pmFreeze(opts) {
  const assets = new Set();
  const warnings = [];
  let holes = 0;
  const absUrl = (u) => {
    try {
      return new URL(u, location.href).href;
    } catch (e) {
      return null;
    }
  };
  const asset = (u) => {
    const t = (u || "").trim();
    if (!t || t.startsWith("#") || /^(javascript|about|mailto|tel|blob):/i.test(t)) return u;
    const a = /^data:/i.test(t) ? t : absUrl(t);
    if (!a) return u;
    assets.add(a);
    return "@@ASSET:" + a + "@@";
  };
  const vh = (t) =>
    t.replace(
      /(^|[^\w.\-])(-?\d*\.?\d+)(?:d|s|l)?vh\b/g,
      (m, pre, n) => pre + "calc(" + n + " * var(--pm-vh))"
    );
  const urls = (t) =>
    t.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/g, (m, q, u) =>
      u.trim().startsWith("#") ? m : 'url("' + asset(u) + '")'
    );
  const decl = (t) => vh(urls(t));
  const escText = (t) =>
    t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;");
  const escAttr = (t) =>
    t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const hole = (t) => {
    if (t.indexOf("{{") >= 0 || t.indexOf("}}") >= 0) holes++;
    return t;
  };
  const VOID = new Set(["area", "br", "col", "embed", "hr", "img", "input", "track", "wbr"]);
  const DROP = new Set([
    "script",
    "noscript",
    "template",
    "style",
    "link",
    "meta",
    "base",
    "title",
    "head",
    "object",
    "embed",
    "slot",
    "param",
    "source",
  ]);
  const DROP_ATTR =
    /^(on[a-z]+|nonce|integrity|srcset|sizes|loading|decoding|fetchpriority|crossorigin|referrerpolicy|autofocus|action|formaction|checked|selected|data-pm-shot)$/i;
  const MEDIA = new Set(["video", "iframe", "canvas", "audio"]);

  const still = (el, id) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const cls = el.getAttribute("class");
    let st = decl(el.getAttribute("style") || "").trim();
    if (st && !st.endsWith(";")) st += ";";
    st +=
      "width:" +
      r.width +
      "px;height:" +
      r.height +
      "px;object-fit:" +
      (cs.objectFit || "cover") +
      ";display:" +
      (cs.display === "inline" ? "inline-block" : cs.display);
    return (
      '<img src="@@SHOT:' +
      id +
      '@@" alt=""' +
      (cls ? ' class="' + escAttr(cls) + '"' : "") +
      ' style="' +
      escAttr(st) +
      '">'
    );
  };

  function ser(n, inSvg) {
    if (n.nodeType === 3) return escText(hole(n.nodeValue));
    if (n.nodeType !== 1) return "";
    const el = n;
    const tag = el.localName;
    const svg = inSvg || tag === "svg";
    if (!svg && DROP.has(tag)) return "";
    const shot = el.getAttribute("data-pm-shot");
    if (shot) return still(el, shot);
    if (!svg && MEDIA.has(tag)) {
      const cls = el.getAttribute("class");
      const st = el.getAttribute("style");
      return (
        "<div" +
        (cls ? ' class="' + escAttr(cls) + '"' : "") +
        (st ? ' style="' + escAttr(decl(st)) + '"' : "") +
        "></div>"
      );
    }
    // A modal dialog or open popover sits in the browser's top layer, which static markup loses:
    // pin it where it is on screen and draw its backdrop as a plain layer beneath it.
    let pin = "";
    let backdrop = "";
    let top = false;
    try {
      top = !svg && (el.matches(":modal") || el.matches(":popover-open"));
    } catch (e) {
      top = false;
    }
    if (top) {
      const r = el.getBoundingClientRect();
      pin =
        "position:fixed;inset:auto;top:" +
        r.top +
        "px;left:" +
        r.left +
        "px;width:" +
        r.width +
        "px;height:" +
        r.height +
        "px;margin:0;max-width:none;max-height:none;transform:none;z-index:2147483646";
      if (el.matches(":modal")) {
        const b = getComputedStyle(el, "::backdrop");
        backdrop =
          '<div aria-hidden="true" style="' +
          escAttr(
            "position:fixed;inset:0;z-index:2147483645;background:" +
              b.backgroundColor +
              ";backdrop-filter:" +
              b.backdropFilter +
              ";-webkit-backdrop-filter:" +
              b.backdropFilter
          ) +
          '"></div>';
      }
    }
    let styled = false;
    let attrs = "";
    for (const a of Array.from(el.attributes)) {
      const name = a.name;
      let v = a.value;
      if (name === "value" && (tag === "input" || tag === "textarea" || tag === "select")) continue;
      if (DROP_ATTR.test(name)) continue;
      if (name === "style") {
        v = decl(v) + (pin ? ";" + pin : "");
        styled = true;
      } else if (name === "src" && tag === "img") v = asset(el.currentSrc || v);
      else if (name === "poster") v = asset(v);
      else if (svg && (name === "href" || name === "xlink:href")) {
        if (!v.trim().startsWith("#")) v = asset(v);
      } else if (name === "href" && tag === "a") {
        if (!v.trim().startsWith("#")) v = absUrl(v) || v;
      }
      hole(v);
      attrs += " " + name + '="' + escAttr(v) + '"';
    }
    if (pin && !styled) attrs += ' style="' + escAttr(pin) + '"';
    if (tag === "img" && !el.hasAttribute("src") && el.currentSrc)
      attrs += ' src="' + escAttr(asset(el.currentSrc)) + '"';
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox" || type === "radio") {
        if (el.checked) attrs += ' checked=""';
      } else if (type !== "hidden" && type !== "password" && type !== "file" && el.value) {
        attrs += ' value="' + escAttr(hole(el.value)) + '"';
      }
    }
    if (tag === "option" && el.selected) attrs += ' selected=""';
    if (!svg && (el.scrollLeft > 0 || el.scrollTop > 0))
      attrs += ' data-pm-scroll="' + el.scrollLeft + "," + el.scrollTop + '"';
    if (!svg && VOID.has(tag)) return backdrop + "<" + tag + attrs + ">";
    let inner = "";
    if (tag === "textarea") inner = escText(hole(el.value || ""));
    else {
      if (el.shadowRoot) warnings.push("shadow root in <" + tag + "> (light DOM kept)");
      for (const c of Array.from(el.childNodes)) inner += ser(c, svg);
    }
    return backdrop + "<" + tag + attrs + ">" + inner + "</" + tag + ">";
  }

  const html = document.documentElement;
  const body = document.body;
  // Animations driven from script (element.animate, motion libraries) hold their end state outside
  // any style attribute; write each animated property's current value inline so the board keeps it.
  for (const a of document.getAnimations()) {
    const fx = a.effect;
    if (!fx || !fx.target || fx.pseudoElement || !fx.getKeyframes) continue;
    // Looping animations keep running on the board from their own CSS; only a finished one can lose its end state.
    if (fx.getComputedTiming && fx.getComputedTiming().iterations === Infinity) continue;
    const cs = getComputedStyle(fx.target);
    const props = new Set();
    for (const k of fx.getKeyframes())
      for (const p of Object.keys(k))
        if (!["offset", "easing", "composite", "computedOffset"].includes(p))
          props.add(p.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()));
    for (const p of props) {
      const v = cs.getPropertyValue(p);
      if (v) fx.target.style.setProperty(p, v);
    }
  }
  let bodyHtml = "";
  for (const c of Array.from(body.childNodes)) bodyHtml += ser(c, false);
  for (const d of Array.from(document.querySelectorAll("dialog[open], [popover]:popover-open"))) {
    warnings.push("top-layer element <" + d.localName + "> drawn in place");
  }
  const css = [];
  for (const sh of Array.from(document.styleSheets)) {
    const own = sh.ownerNode;
    if (own && own.closest && own.closest("svg")) continue;
    const media = (sh.media && sh.media.mediaText) || "";
    if (sh.href) {
      css.push({ href: sh.href, media });
      continue;
    }
    let text = own ? own.textContent || "" : "";
    if (!text.trim()) {
      try {
        text = Array.from(sh.cssRules)
          .map((r) => r.cssText)
          .join("\n");
      } catch (e) {
        warnings.push("unreadable inline stylesheet");
      }
    }
    css.push({ text, base: location.href, media });
  }
  for (const sh of Array.from(document.adoptedStyleSheets || [])) {
    try {
      css.push({
        text: Array.from(sh.cssRules)
          .map((r) => r.cssText)
          .join("\n"),
        base: location.href,
        media: "",
      });
    } catch (e) {
      warnings.push("unreadable adopted stylesheet");
    }
  }
  const htmlStyle = decl(html.getAttribute("style") || "");
  const bcs = getComputedStyle(body);
  // The browser's own body margin (8px on a page with no reset, such as an email) has to travel with the body's stand-in.
  const bodyStyle = decl(
    (body.getAttribute("style") || "") + ";margin:" + bcs.margin + ";padding:" + bcs.padding
  );
  return {
    bodyHtml,
    htmlClass: html.getAttribute("class") || "",
    bodyClass: body.getAttribute("class") || "",
    htmlStyle,
    bodyStyle,
    lang: html.getAttribute("lang") || "en",
    title: document.title,
    width: window.innerWidth,
    viewportHeight: window.innerHeight,
    fullHeight: Math.max(html.scrollHeight, body.scrollHeight),
    scrollY: window.scrollY,
    css,
    assets: Array.from(assets),
    holes,
    warnings,
  };
}
