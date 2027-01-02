import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildFace } from "@features/meet/server/face";

// The avatar package is installed only where the bot runs, so a stand-in keeps what it is told and
// draws a canvas it moves with CSS, as the real one does.
const STAND_IN = `export function mountAvatar(host, first) {
  var c = document.createElement("canvas");
  c.width = c.height = 10;
  Object.assign(c.style, { left: "-5px", top: "-6px", width: "20px", height: "20px" });
  Object.defineProperty(c.style, "transform", { value: "matrix(1,0,0,1,3,4)" });
  host.append(c);
  window.told = [first];
  return { update: function (o) { window.told.push(o); } };
}`;

type Pose = Record<string, unknown> & { sy: number };
type State = string | { id: string; pose(c: unknown): Pose };
interface Face {
  error: string | null;
  paint(g: unknown, x: number, y: number, s: number): boolean;
  activity(s: string): void;
  update(level: number, card: boolean): void;
  feel(name: string, hold?: number): void;
}

const dir = mkdtempSync(join(tmpdir(), "jarvis-face-"));
let clock = 0;
let code = "";
beforeAll(async () => {
  const dom = join(dir, "node_modules", "open-bot-avatar", "dist", "dom");
  mkdirSync(join(dom, "materials"), { recursive: true });
  writeFileSync(join(dom, "index.js"), STAND_IN);
  writeFileSync(join(dom, "materials", "fluffy.js"), 'export const fluffy = { id: "fluffy" };');
  const built = await buildFace(dir);
  if ("error" in built) throw new Error(built.error);
  code = built.code;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function face() {
  clock = 1000;
  const { window } = new JSDOM("<body></body>", { runScripts: "outside-only" });
  Object.defineProperty(window.performance, "now", { value: () => clock });
  window.eval(code);
  const w = window as unknown as { __jmFace: Face; told: { state?: State; mood?: string }[] };
  const g = Object.fromEntries(
    ["save", "translate", "scale", "transform", "drawImage", "restore"].map((n) => [n, vi.fn()])
  );
  const f = w.__jmFace;
  /** What the figure shows after one more frame. */
  const shows = () => {
    f.paint(g, 0, 0, 500);
    const { state, mood } = w.told.filter((o) => o.state).at(-1)!;
    return (typeof state === "string" ? state : state!.id) + (mood === "happy" ? ", happy" : "");
  };
  return { f, g, shows, told: () => w.told };
}

describe("Jarvis's face", () => {
  it("says so when its package is not there, so the tile keeps its orb", async () => {
    expect(await buildFace(tmpdir())).toEqual({ error: "open-bot-avatar is not installed" });
  });

  it("paints the figure where the library put it, at the size asked for", () => {
    const { f, g, told } = face();
    expect(f.paint(g, 390, 36, 250)).toBe(true);
    expect(told()[0]).toMatchObject({ definition: { id: "jarvis" }, reducedMotion: false });
    expect(g.translate).toHaveBeenCalledWith(390, 36);
    expect(g.scale).toHaveBeenCalledWith(0.5, 0.5);
    expect(g.transform).toHaveBeenCalledWith(1, 0, 0, 1, 3, 4);
    expect(g.drawImage).toHaveBeenCalledWith(expect.anything(), -5, -6, 20, 20);
  });

  it("looks up first and shows the three dots only when it thinks for longer", () => {
    const { f, shows } = face();
    expect(shows()).toBe("listening");
    f.activity("thinking");
    expect(shows()).toBe("pondering");
    clock += 500;
    expect(shows()).toBe("thinking");
    f.activity("speaking");
    expect(shows()).toBe("speaking");
  });

  it("shows a feeling while it listens, never instead of thinking or a pause", () => {
    const { f, shows } = face();
    f.feel("busy", 90);
    expect(shows()).toBe("working");
    f.activity("thinking");
    expect(shows()).toBe("pondering");
    f.activity("listening");
    expect(shows()).toBe("working");
    f.feel("busy", 0);
    clock += 1;
    expect(shows()).toBe("listening");
    f.feel("delighted", 4);
    expect(shows()).toBe("done, happy");
    f.activity("paused");
    expect(shows()).toBe("paused, happy");
    f.activity("listening");
    clock += 4100;
    expect(shows()).toBe("listening");
    f.feel("unsure", 3);
    expect(shows()).toBe("unsure");
  });

  it("stretches with its voice", () => {
    const { f, shows, told } = face();
    f.activity("speaking");
    shows();
    const { pose } = told()
      .filter((o) => o.state)
      .at(-1)!.state as Exclude<State, string>;
    const rest = () => ({ yaw: 0, pitch: 0, roll: 0, lift: 0, sx: 1, sy: 1, gazeX: 0, gazeY: 0 });
    const c = { rest, base: rest(), wave: () => 0, t: 1, time: 1, live: 1 };
    expect(pose(c).sy).toBe(1);
    for (let i = 0; i < 20; i++) f.update(1, false);
    expect(pose(c).sy).toBeGreaterThan(1.1);
    for (let i = 0; i < 40; i++) f.update(0, false);
    expect(pose(c).sy).toBeCloseTo(1, 2);
  });
});
