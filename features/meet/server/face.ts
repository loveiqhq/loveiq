import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Jarvis's face on its camera tile: a visi figure (github.com/joshkim456/visi, MIT), drawn by visi's
 * own WebGL renderer and copied into the tile the page script paints (page-script.ts, `draw`).
 *
 * visi lives only where the bot runs (~/jarvis-meet on the Studio: `npm i visi-react@0.2.0
 * --ignore-scripts`), never in the web app. Its React component is not used: its renderer
 * (`mount`) and store (`createVisi`) are, from their files, pinned to 0.2.0. Without visi, or
 * without WebGL, the tile keeps its orb, so removing ~/jarvis-meet/node_modules/visi-react is the
 * off switch.
 *
 * visi draws on requestAnimationFrame, which stops while the Studio's screen sleeps. Its frames wait
 * in a queue here instead, and the tile's own timer draws one and copies it in the same task.
 */

/** How Jarvis looks: the visitor figure, resting calm, its warm and delighted colours made purple (no orange). */
const LOOK = {
  figure: "visitor",
  restingMood: "calm",
  followPointer: false,
  colours: {
    feelings: {
      warm: ["#e3d7ff", "#9c7dff", "#4b2fb8"],
      delighted: ["#ffd6f5", "#c77dff", "#5b3fd1"],
    },
  },
};

const entry = (dir: string) => {
  const core = join(dir, "node_modules", "visi-react", "dist", "core");
  return `
import { createVisi } from ${JSON.stringify(join(core, "state.js"))};
import { mount } from ${JSON.stringify(join(core, "render.js"))};

var queue = [], seq = 0;
globalThis.__jmRaf = function (cb) { seq += 1; queue.push({ id: seq, cb: cb }); return seq; };
globalThis.__jmCaf = function (id) { queue = queue.filter(function (q) { return q.id !== id; }); };

var visi = null, view = null, canvas = null, was = null, want = "listening", small = null;
var face = { error: null };
var apply = function () {
  if (!visi || !view || face.error || want === was) return;
  if (was === "thinking" || was === "paused") visi.feel(null);
  if (want === "thinking") { visi.think(); visi.feel("curious", { over: 0.4 }); }
  else if (want === "speaking") visi.speak();
  else if (want === "paused") { visi.idle(); visi.feel("docile", { over: 1 }); }
  else visi.listen();
  was = want;
};
// One frame, drawn now: the page script copies the canvas right after, in the same task.
face.frame = function () {
  if (face.error) return null;
  try {
    if (!canvas) {
      if (!document.body) return null;
      canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.cssText = "position:fixed;left:-4000px;top:0;width:480px;height:480px;pointer-events:none";
      document.body.appendChild(canvas);
      // the store is kept only once its renderer runs: WebGL may be missing (then the orb)
      var made = createVisi(${JSON.stringify(LOOK)});
      view = mount(canvas, made, { target: { x: 0, y: 0 } });
      visi = made;
      apply();
    }
    var due = queue, now = performance.now();
    queue = [];
    due.forEach(function (q) { q.cb(now); });
    return canvas;
  } catch (e) {
    face.error = String((e && e.message) || e);
    return null;
  }
};
// What Jarvis is doing, applied at once, so a feeling asked for right after it still holds.
face.activity = function (s) { want = s; apply(); };
// Each frame: its voice's loudness while it speaks, and whether a card is up (it looks down at it).
face.update = function (level, card) {
  if (!visi || !view || face.error) return;
  if (was === "speaking") visi.voice(level);
  if (card !== small) { small = card; view.update({ target: card ? { x: 0, y: -0.5 } : { x: 0, y: 0 } }); }
};
face.feel = function (name, hold) { if (visi) visi.feel(name, hold ? { hold: hold } : undefined); };
face.accent = function (name) { if (visi) visi.accent(name); };
window.__jmFace = face;
`;
};

/** The face's page code (an init script, main frame only), or why there is none. */
export async function buildFace(dir: string): Promise<{ code: string } | { error: string }> {
  if (!existsSync(join(dir, "node_modules", "visi-react", "dist", "core", "render.js")))
    return { error: "visi is not installed" };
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
      define: { requestAnimationFrame: "__jmRaf", cancelAnimationFrame: "__jmCaf" },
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
