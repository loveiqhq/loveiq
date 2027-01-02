import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Jarvis's face on its camera tile: an Open Bot Avatar (github.com/DominikScholz/open-bot-avatar,
 * MIT), a soft purple heart with two eyes. Its own renderer paints each frame to a canvas, which the
 * page script copies into the tile (page-script.ts, `draw`).
 *
 * The package lives only where the bot runs (~/jarvis-meet on the Studio: `npm i
 * open-bot-avatar@0.5.2 --ignore-scripts`), never in the web app. Without it the tile keeps its orb,
 * so removing ~/jarvis-meet/node_modules/open-bot-avatar is the off switch. Without WebGL2 the heart
 * is drawn flat.
 *
 * It draws on requestAnimationFrame, which stops while the Studio's screen sleeps. Its frames wait in
 * a queue here instead, and the tile's own timer draws one and copies it in the same task.
 */

/** The figure: any outline in a 100 x 100 box with its eyes, so another one is a change of this line. */
const HEART = {
  version: 1,
  id: "jarvis",
  name: "Jarvis",
  body: {
    path: "M50 86C41 86 11 66 11 41C11 25 21 15 34 15C41 15 46 18 50 22C54 18 59 15 66 15C79 15 89 25 89 41C89 66 59 86 50 86Z",
  },
  eyes: { x: 50, y: 46, spacing: 20, scale: 1.45 },
};
const COLOR = "#9c7dff";

const entry = (dir: string) => {
  const dist = join(dir, "node_modules", "open-bot-avatar", "dist", "dom");
  return `
import { mountAvatar } from ${JSON.stringify(join(dist, "index.js"))};
import { fluffy } from ${JSON.stringify(join(dist, "materials", "fluffy.js"))};

var queue = [], seq = 0;
globalThis.__jmRaf = function (cb) { seq += 1; queue.push({ id: seq, cb: cb }); return seq; };
globalThis.__jmCaf = function (id) { queue = queue.filter(function (q) { return q.id !== id; }); };

// The host's side in CSS pixels: what the tile shows at its largest, so a copy is never blown up.
var SIZE = 500;
var avatar = null, host = null, voice = 0, shown = "", card = false;
var want = "listening", since = 0, feeling = null, feelUntil = 0, nodAt = -9, zero = performance.now();
var face = { error: null };

// A dip that fades out within a second: a nod.
var dip = function (age) { return age >= 0 && age < 1 ? Math.sin(age * Math.PI * 2) * (1 - age) : 0; };
var every = function (t, period) { return ((t % period) + period) % period; };
var nod = function (pose, d) { pose.pitch += 0.16 * d; pose.lift -= 1.1 * Math.max(0, d); };

var STATES = {
  // leans in and nods now and then, as someone who listens does
  listening: { id: "listening", pose: function (c) {
    var p = c.rest();
    p.roll += 2.2 * c.wave(9);
    nod(p, dip(every(c.t, 8.3)) * c.live + dip(c.time - nodAt));
    return p;
  } },
  // looks up for a moment before the three dots, so a quick answer doesn't flicker
  pondering: { id: "pondering", pose: function (c) {
    var p = c.rest();
    p.pitch += 0.07; p.roll = -5; p.gazeX = 0.5; p.gazeY = -0.8; p.squintL = 0.2; p.squintR = 0.3;
    return p;
  } },
  // stretches with the voice, sways, and looks at whoever is there
  speaking: { id: "speaking", pose: function (c) {
    var p = c.rest(0.85);
    p.sy += 0.11 * voice; p.sx -= 0.055 * voice; p.lift -= 3.4 * voice;
    p.roll = 3.2 * c.wave(2.7); p.yaw += 0.09 * c.wave(3.9);
    p.gazeX *= 0.3; p.gazeY *= 0.3;
    nod(p, dip(c.time - nodAt));
    return p;
  } },
  // tilts its head and looks away with one eye narrowed
  unsure: { id: "unsure", pose: function (c) {
    var p = c.rest(1.1);
    p.roll = 9 + 1.5 * c.wave(3.1); p.yaw += 0.1; p.gazeX = 0.65; p.gazeY = -0.45; p.squintL = 0.5; p.squintR = 0.08;
    return p;
  } },
  // eyes closed, slow breath
  paused: { id: "paused", pose: function (c) {
    var p = Object.assign({}, c.base), breath = c.wave(5.4);
    p.eyes = { arc: 0, slit: 1 }; p.pitch += 0.12; p.roll = 5; p.sy = 0.975 + 0.02 * breath; p.sx = 1.012 - 0.012 * breath;
    return p;
  } },
};
// What a feeling looks like: a state of its own for a while, or a mood on top of what he is doing.
var FEELINGS = { delighted: "done", unsure: "unsure", busy: "working" };

var look = function (now) {
  if (feeling && now > feelUntil) feeling = null;
  if (want === "listening" && FEELINGS[feeling]) return FEELINGS[feeling];
  if (want === "thinking") return now - since > 450 ? "thinking" : "pondering";
  return STATES[want] ? want : "listening";
};

// One frame, drawn now, into the tile's own canvas: x and y are its top left corner, s its side.
face.paint = function (g, x, y, s) {
  if (face.error) return false;
  try {
    if (!host) {
      if (!document.body) return false;
      host = document.createElement("div");
      host.setAttribute("aria-hidden", "true");
      host.style.cssText = "position:fixed;left:-4000px;top:0;width:" + SIZE + "px;height:" + SIZE + "px;pointer-events:none";
      document.body.appendChild(host);
      avatar = mountAvatar(host, { definition: ${JSON.stringify(HEART)}, color: ${JSON.stringify(COLOR)}, eyeColor: "#150d26", material: fluffy, reducedMotion: false, state: STATES.listening, label: "" });
    }
    var now = performance.now(), next = look(now) + (feeling === "warm" || feeling === "delighted" ? "+" : "");
    if (next !== shown) {
      shown = next;
      var name = next.replace("+", "");
      avatar.update({ state: STATES[name] || name, mood: next === name ? "neutral" : "happy" });
    }
    var due = queue;
    queue = [];
    due.forEach(function (q) { q.cb(now); });
    var c = host.querySelector("canvas");
    if (!c || !c.width) return false;
    // the library moves its canvas with CSS: the same offset and matrix, on the tile
    var m = /matrix\\(([^)]+)\\)/.exec(c.style.transform), k = s / SIZE;
    g.save();
    g.translate(x, y); g.scale(k, k);
    if (m) g.transform.apply(g, m[1].split(",").map(Number));
    g.drawImage(c, parseFloat(c.style.left) || 0, parseFloat(c.style.top) || 0, parseFloat(c.style.width), parseFloat(c.style.height));
    g.restore();
    return true;
  } catch (e) {
    face.error = String((e && e.message) || e);
    return false;
  }
};
// What Jarvis is doing.
face.activity = function (s) { if (s !== want) { want = s; since = performance.now(); } };
// Each frame: its voice's loudness while it speaks, and whether a card is up (it looks down at it).
face.update = function (level, up) {
  voice += (level - voice) * (level > voice ? 0.55 : 0.25);
  if (up !== card && avatar) { card = up; avatar.update({ lookAt: up ? { x: 0, y: 0.9 } : null }); }
};
face.feel = function (name, hold) { feeling = name; feelUntil = performance.now() + (hold === undefined ? 3 : hold) * 1000; };
face.accent = function () { nodAt = (performance.now() - zero) / 1000; };
window.__jmFace = face;
`;
};

/** The face's page code (an init script, main frame only), or why there is none. */
export async function buildFace(dir: string): Promise<{ code: string } | { error: string }> {
  if (!existsSync(join(dir, "node_modules", "open-bot-avatar", "dist", "dom", "index.js")))
    return { error: "open-bot-avatar is not installed" };
  try {
    // by name: esbuild is a tool here, not a dependency of the web app's code
    const name = "esbuild";
    const esbuild = (await import(name)) as {
      build(o: object): Promise<{ outputFiles: { text: string }[] }>;
    };
    const out = await esbuild.build({
      stdin: { contents: entry(dir), resolveDir: dir, sourcefile: "jarvis-face.js" },
      bundle: true,
      write: false,
      format: "iife",
      minify: true,
      target: "chrome120",
      define: {
        requestAnimationFrame: "__jmRaf",
        cancelAnimationFrame: "__jmCaf",
        // Chrome calls the page hidden while the screen sleeps, and its host sits outside the window:
        // for the library it is always in view, at its one size, one pixel a pixel
        "document.hidden": "false",
        "window.devicePixelRatio": "1",
        IntersectionObserver: "undefined",
        ResizeObserver: "undefined",
      },
      // Meet's frames get the page script too; the face is drawn only in the call's own page
      banner: { js: "if(window.top===window&&!window.__jmFace){" },
      footer: { js: "}" },
      logLevel: "silent",
    });
    const code = out.outputFiles[0]?.text;
    return code ? { code } : { error: "esbuild wrote nothing" };
  } catch (err) {
    return { error: String(err).slice(0, 300) };
  }
}
