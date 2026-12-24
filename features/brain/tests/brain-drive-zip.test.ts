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
      'DB_PASSWORD = [redacted]\nURL = "postgres://app:[redacted]@db.example.com/x"\n' +
        "bot_token = [redacted]\n" +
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

  // A mask that stops early leaves the rest of the secret standing, so whole lines are compared.
  it.each([
    ["a.py", 'password = "my hunter2 phrase"', "password = [redacted]"],
    ["a.py", 'password = """hunter2"""', "password = [redacted]"],
    // Without quotes: in a docstring, or a line somebody pasted.
    ["a.py", "bot_token=123456789:AAH-x_y", "bot_token=[redacted]"],
    ["a.py", "password: 20042004hunter", "password: [redacted]"],
    ["a.py", "bot_token=123456789:AAH-x_y  # test bot", "bot_token=[redacted]  # test bot"],
    ["a.py", "DB_PASSWORD=hunter2$x;y python app.py", "DB_PASSWORD=[redacted] python app.py"],
    ["a.py", "password: hunter$two;x", "password: [redacted]"],
    ["a.py", "Authorization: Bearer hunter-two-three", "Authorization: [redacted]"],
    ["a.html", "<p>Password: hunter-two</p>", "<p>Password: [redacted]</p>"],
    ["a.js", 'const token = process.env.TOKEN2 || "hunter2";', "const token = [redacted]"],
    // The first string is not all of it.
    ["a.js", 'const token = "" || "hunter2";', "const token = [redacted]"],
    ["a.py", 'token = "dev" if local else "hunter2"', "token = [redacted]"],
    ["a.py", `token = os.getenv("TOKEN", "${"hunter2".repeat(50)}")`, 'token = [redacted]")'],
    ["a.py", 'cfg["api-key"] = "hunter2"', 'cfg["api-key"] = [redacted]'],
    ["a.py", 'h = {"Authorization": "Bearer hunter2"}', 'h = {"Authorization": [redacted]}'],
    ["a.py", 'password = os.getenv("DB_PASSWORD", "hunter2")', "password = [redacted]"],
    ["a.py", 'def f(token: str = "hunter2", n: int = 3):', "def f(token: [redacted]"],
    ["a.py", "x = 1  # password: hunter2, for (now)", "x = 1  # password: [redacted]"],
    ["a.py", "    password: hunter2", "    password: [redacted]"],
    ["a.js", 'const token = "ab\\"hunter2";', "const token = [redacted];"],
    ["a.js", 'const token =\n  "hunter2";', "const token =\n  [redacted];"],
    ["a.js", "if (password !== 'hunter2') stop();", "if (password !== [redacted]) stop();"],
    // Handed over without a sign, or on the next line.
    ["a.py", 'Client(os.getenv("API_KEY", "hunter2"))', 'Client(os.getenv("API_KEY", [redacted]))'],
    ["a.md", 'Client(os.getenv("API_KEY", "hunter2"))', 'Client(os.getenv("API_KEY", [redacted]))'],
    ["a.js", 'r.set("Authorization", "Bearer hunter2");', 'r.set("Authorization", [redacted]);'],
    ["a.js", "run(process.env.TOKEN ?? 'hunter2');", "run(process.env.TOKEN ?? [redacted]);"],
    ["a.js", "run(env.TOKEN || 'hunter2');", "run(env.TOKEN || [redacted]);"],
    ["a.py", 'run(environ.get("TOKEN") or "hunter2")', 'run(environ.get("TOKEN") or [redacted])'],
    ["a.py", 'token = \\\n    "hunter2"', "token = \\\n    [redacted]"],
    ["a.js", "run(); // token: hunter-two now", "run(); // token: [redacted]"],
    ["a.json", '{"password":"hunter2","long name":"x"}', '{"password":[redacted],"long name":"x"}'],
    ["a.py", 'user, password = "ana", "hunter2"', "user, password = [redacted]"],
    ["a.py", 'token = (\n    "hunter2"\n)', "token = (\n    [redacted]\n)"],
    ["a.js", 'token:\n    "hunter2",', "token:\n    [redacted],"],
    ["a.js", "/* password: hunter-two */", "/* password: [redacted]"],
    ["a.json", '{"password":20042004,"n":"x"}', '{"password":[redacted],"n":"x"}'],
    [
      "a.json",
      '{"name":"DB_PASSWORD","value":"hunter2"}',
      '{"name":"DB_PASSWORD","value":[redacted]}',
    ],
    ["a.yml", "- name: DB_PASSWORD\n  value: hunter2", "- name: DB_PASSWORD\n  value: [redacted]"],
    ["a.yml", "secret: 'it''s hunter2'", "secret: [redacted]"],
    ["a.yml", "DB_PASSWORD_2: a$b,c;hunter2", "DB_PASSWORD_2: [redacted]"],
    ["a.yml", "password: x $y # was hunter2", "password: [redacted]"],
    ["a.yml", "password: ${DB_PASSWORD:-hunter2}", "password: [redacted]"],
    ["a.yml", "password: |-\n  hunter2\n  hunter3", "password: [redacted]"],
    ["a.md", "**Passwort:** hunter2, ask Ana Test", "**Passwort:[redacted]"],
    ["a.txt", "Password:\n\nhunter2", "Password:\n\n[redacted]"],
  ])("masks the whole secret in %s: %s", async (name, typed, indexed) => {
    const zip = new JSZip();
    zip.file(name, `before\n${typed}\nafter`);
    expect(await zipText(await zip.generateAsync({ type: "uint8array" }))).toBe(
      `## ${name}\nbefore\n${indexed}\nafter`
    );
  });

  it.each([
    ["a.js", "const token = process.env.BOT_TOKEN;\nconst secret = makeSecret(1);"],
    ["a.js", 'let token = "";\nconst opts = { token: ctx.token, name: "x" };'],
    ["a.json", '{"token":null,"reasons":["D1","D7"],"tokens":12}'],
    ["a.json", '{"text":"It stays a secret","next one":"and goes on"}'],
    // One line, and the // in its address starts no comment.
    ["a.json", `{"url":"https://example.com","token":null,"text":"${"word ".repeat(60)}"}`],
    ["a.py", 'api_key = os.environ["API_KEY"]\ntoken = tokens[i]\ndef f(token: str, n: int):'],
    ["a.py", 'if not token:\n    return\nclass Token:\n    """One word."""'],
    ["a.yml", 'password: ${DB_PASSWORD}\ntoken: "${BOT_TOKEN}"\nport: 5432'],
    ["a.yml", "token: ${{ secrets.BOT_TOKEN }}"],
  ])(
    "leaves %s alone where it only says where a secret comes from, or has none",
    async (name, text) => {
      const zip = new JSZip();
      zip.file(name, text);
      expect(await zipText(await zip.generateAsync({ type: "uint8array" }))).toBe(
        `## ${name}\n${text}`
      );
    }
  );

  // Minified code is one line. The e-mail count was quadratic on it: 18 s for this file, and
  // nothing else in the jobs container runs meanwhile.
  it.each(["a", "token= x "])("reads a very long line of %j without stalling", async (unit) => {
    const zip = new JSZip();
    zip.file("bundle.js", unit.repeat((200 * 1024) / unit.length));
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

  /** `count` files of 3 MB called big0.txt, big1.txt…, between a.md and z.md. */
  async function withBigFiles(count: number, honest: boolean): Promise<Uint8Array> {
    const zip = new JSZip();
    zip.file("a.md", "first");
    for (let n = 0; n < count; n++) zip.file(`big${n}.txt`, "x".repeat(3 * 1024 * 1024));
    zip.file("z.md", "last");
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    if (honest) return bytes;
    // Forge their unpacked size down to 10 bytes in the local and central headers.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const name = new TextEncoder().encode("big");
    for (let i = 0; i + 49 < bytes.length; i++) {
      const sig = view.getUint32(i, true);
      const nameAt = sig === 0x04034b50 ? i + 30 : sig === 0x02014b50 ? i + 46 : -1;
      if (nameAt < 0 || !name.every((b, k) => bytes[nameAt + k] === b)) continue;
      view.setUint32(i + (sig === 0x04034b50 ? 22 : 24), 10, true);
    }
    return bytes;
  }

  it("cuts off an entry whose header lies about its size, by counting what really comes out", async () => {
    const text = await zipText(await withBigFiles(1, false));
    expect(text).toContain("## a.md\nfirst\n\n## z.md\nlast");
    expect(text).toContain("[left out of this zip: 1, too big");
  });

  it("counts what it unpacked of a rejected entry too, so an archive of liars is given up", async () => {
    const text = await zipText(await withBigFiles(10, false));
    expect(text).toContain("## a.md\nfirst");
    expect(text).not.toContain("z.md");
    expect(text).toContain("[left out of this zip: 11, too big");
  });

  it("refuses honest big files before unpacking them, so they cost the others nothing", async () => {
    const text = await zipText(await withBigFiles(10, true));
    expect(text).toContain("## a.md\nfirst\n\n## z.md\nlast");
    expect(text).toContain("[left out of this zip: 10, too big");
  });

  it("gives up when the run is out of time, rather than return half a package", async () => {
    await expect(zipText(await engineZip(), () => true)).rejects.toThrow("time-budget");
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
