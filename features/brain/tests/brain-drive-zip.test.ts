import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import logger from "@shared/observability/logger";
import { zipText } from "@features/brain/server/ingest/drive";

/** A handover package the way Sanjin sends them: code, data and notes, plus what must stay out. */
async function engineZip(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("engine/engine.py", "def score(answers):\n    return answers\n");
  zip.file("engine/gen.py", "print('report')\n");
  zip.file("expected/Mia.json", '{"reasons": ["D1", "D7", "D2"]}');
  zip.file("README.md", "Run gen.py to rebuild every expected report.");
  zip.file("cover.png", new Uint8Array([137, 80, 78, 71]));
  zip.file("__MACOSX/engine/._engine.py", "binary junk");
  zip.file(".env", "API_KEY=never-index-this");
  zip.file("config/secrets.json", '{"token": "never-index-this"}');
  // As some Windows tools write a path.
  zip.file("app\\.vscode\\settings.json", '{"note": "never-index-this"}');
  // Assembled, so no scanner takes a fixture for a key.
  const pem = ["-----BEGIN PRIVATE", "KEY-----never-index-this"].join(" ");
  zip.file("deploy/key.json", JSON.stringify({ type: "service_account", private_key: pem }));
  zip.file("dump.sql", "INSERT INTO users VALUES ('never-index-this');");
  return zip.generateAsync({ type: "uint8array" });
}

describe("zipText: the text files inside a Drive zip", () => {
  it("reads code, data and notes, each under its own path, in path order", async () => {
    const text = await zipText(await engineZip());
    expect(text).toContain("## engine/engine.py\ndef score(answers):");
    expect(text).toContain("## engine/gen.py");
    expect(text).toContain('## expected/Mia.json\n{"reasons": ["D1", "D7", "D2"]}');
    expect(text).toContain("## README.md\nRun gen.py");
    const order = ["engine/engine.py", "engine/gen.py", "expected/Mia.json", "README.md"];
    const at = order.map((path) => text.indexOf(`## ${path}`));
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("leaves out images, SQL dumps, macOS metadata, hidden files and anything that is or holds a secret", async () => {
    const text = await zipText(await engineZip());
    expect(text).not.toContain("cover.png");
    expect(text).not.toContain("__MACOSX");
    expect(text).not.toContain("never-index-this");
  });

  it("masks a password typed into code, and says where a file held a key", async () => {
    const zip = new JSZip();
    // Assembled, as in brain-credentials.test.ts: no secret-shaped literal in this repository.
    const db = ["postgres://app", "never-index-this@db.example.com/x"].join(":");
    zip.file(
      "config.py",
      `DB_PASSWORD = "never-index-this"\nURL = "${db}"\nbot_token = 'never-index-this'\n` +
        `api_key = os.environ["API_KEY"]\n`
    );
    // No quotes in YAML, and no user name in a Redis address.
    const redis = ["redis://", "never-index-this@cache.example.com"].join(":");
    zip.file(
      "docker-compose.yml",
      `POSTGRES_PASSWORD: never-index-this\nCACHE: ${redis}\nport: 5432\n`
    );
    zip.file("setup.json", `{"stripe": "${"sk_live_" + "EXAMPLEONLY0123456789abcdef"}"}`);
    const text = await zipText(await zip.generateAsync({ type: "uint8array" }));
    expect(text).toContain(
      'DB_PASSWORD = "[redacted]"\nURL = "postgres://app:[redacted]@db.example.com/x"\n' +
        "bot_token = '[redacted]'\n" +
        'api_key = os.environ["API_KEY"]'
    );
    expect(text).toContain(
      "POSTGRES_PASSWORD: [redacted]\nCACHE: redis://:[redacted]@cache.example.com\nport: 5432"
    );
    expect(text).not.toContain("never-index-this");
    expect(text).toContain("## setup.json\n[not indexed: this file holds a key");
    expect(text).not.toContain("EXAMPLEONLY");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "setup.json" }),
      expect.stringContaining("holds a key")
    );
  });

  // Minified code is one line. The e-mail count was quadratic on it: 18 s for this file, and
  // nothing else in the jobs container runs meanwhile.
  it("reads a very long line without stalling", async () => {
    const zip = new JSZip();
    zip.file("bundle.js", "a".repeat(200 * 1024));
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const started = Date.now();
    await zipText(bytes);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("refuses an entry that unpacks to more than 2 MB, and says one is missing", async () => {
    const zip = new JSZip();
    zip.file("notes.md", "kept");
    zip.file("big.txt", "x".repeat(3 * 1024 * 1024));
    const text = await zipText(
      await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })
    );
    expect(text).toContain("## notes.md\nkept");
    expect(text).not.toContain("big.txt");
    expect(text).toContain("[left out of this zip: 1, too big");
  });

  /** Each file small enough, the package not: without a total, 400 files of 2 MB are 800 MB. */
  it("stops at 8 MB in all and at 400 files, and says how many are missing", async () => {
    const heavy = new JSZip();
    for (const n of ["a", "b", "c", "d", "e"]) heavy.file(`${n}.txt`, `${n}\n`.repeat(950_000));
    const big = await zipText(
      await heavy.generateAsync({ type: "uint8array", compression: "DEFLATE" })
    );
    expect(big).toContain("## d.txt");
    expect(big).not.toContain("## e.txt");
    expect(big).toContain("[left out of this zip: 1, too big");

    const many = new JSZip();
    for (let n = 100; n < 502; n++) many.file(`${n}.txt`, `note ${n}`);
    const text = await zipText(await many.generateAsync({ type: "uint8array" }));
    expect(text).toContain("## 499.txt\nnote 499");
    expect(text).not.toContain("## 500.txt");
    expect(text).toContain("[left out of this zip: 2, too big");
  });

  it("cuts off an entry whose header lies about its size, by counting what really comes out", async () => {
    const zip = new JSZip();
    zip.file("notes.md", "kept");
    zip.file("liar.txt", "x".repeat(3 * 1024 * 1024));
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    // Forge liar.txt's unpacked size down to 10 bytes in its local and central headers.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const name = new TextEncoder().encode("liar.txt");
    for (let i = 0; i + 46 < bytes.length; i++) {
      const sig = view.getUint32(i, true);
      const nameAt = sig === 0x04034b50 ? i + 30 : sig === 0x02014b50 ? i + 46 : -1;
      if (nameAt < 0 || !name.every((b, k) => bytes[nameAt + k] === b)) continue;
      view.setUint32(i + (sig === 0x04034b50 ? 22 : 24), 10, true);
    }
    const text = await zipText(bytes);
    expect(text).toContain("## notes.md\nkept");
    expect(text).not.toContain("liar.txt");
  });

  it("an empty, damaged or password-locked archive is a dud, not an error", async () => {
    const whole = await engineZip();
    expect(await zipText(new Uint8Array())).toBe("");
    expect(await zipText(whole.slice(0, 300))).toBe("");
    // Locked: the flag every entry of a password-protected zip carries.
    const view = new DataView(whole.buffer, whole.byteOffset, whole.byteLength);
    for (let i = 0; i + 46 < whole.length; i++) {
      const sig = view.getUint32(i, true);
      if (sig === 0x04034b50) view.setUint16(i + 6, 1, true);
      if (sig === 0x02014b50) view.setUint16(i + 8, 1, true);
    }
    expect(await zipText(whole)).toBe("");
  });

  /**
   * The real "Engine · Final" lost its README, run.py and test profiles on 2026-12-24: its
   * out/ folder repeats expected/ byte for byte, and the text was cut at the end.
   */
  it("reads a repeated file once, and never drops the files that sort last", async () => {
    const zip = new JSZip();
    const report = (n: number) => `{"profile": ${n}}\n`.repeat(9_000);
    for (const n of [1, 2, 3]) {
      zip.file(`expected/${n}.json`, report(n));
      zip.file(`out/${n}.json`, report(n));
    }
    zip.file("run.py", "print('run me first')");
    const text = await zipText(await zip.generateAsync({ type: "uint8array" }));
    expect(text).toContain("## expected/3.json");
    expect(text).not.toContain("## out/");
    expect(text).toContain("## run.py\nprint('run me first')");
    expect(text).not.toContain("[truncated");
  });

  it("cuts the biggest file of a package that is too long, not the last ones, and says so", async () => {
    const zip = new JSZip();
    zip.file("a.json", '{"row": 1}\n'.repeat(90_000));
    zip.file("z.md", "The last file.");
    const text = await zipText(await zip.generateAsync({ type: "uint8array" }));
    expect(text.length).toBeLessThan(810_000);
    expect(text).toContain("[truncated: this file is longer than the brain indexes");
    expect(text).toContain("## z.md\nThe last file.");
  });

  /** What a Drive file of its own is refused for, it is refused for inside a zip too. */
  it("leaves out contracts, CVs, lists of people, private legal papers, chats and data exports", async () => {
    const zip = new JSZip();
    zip.file("README.md", "kept");
    zip.file("legal/Freelance Agreement.md", "never-index-this");
    zip.file("people/CV_Ana_Test.txt", "never-index-this");
    zip.file("letter.md", "never-index-this, Amtsgericht Mitte");
    zip.file(
      "readers.json",
      Array.from({ length: 25 }, (_, i) => `never-index-this${i}@example.com`).join("\n")
    );
    zip.file(
      "_chat.txt",
      [1, 2, 3].map((n) => `[17.12.2026, 10:0${n}:00] Ana Test: never-index-this`).join("\n")
    );
    zip.file("report_session.csv", "id,ip_address\n1,never-index-this");
    expect(await zipText(await zip.generateAsync({ type: "uint8array" }))).toBe(
      "## README.md\nkept"
    );
  });
});
