import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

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
  zip.file("deploy/key.json", '{"type": "service_account", "private_key_id": "never-index-this"}');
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

  it("refuses an entry that says it unpacks to more than 2 MB, before unpacking it", async () => {
    const zip = new JSZip();
    zip.file("notes.md", "kept");
    zip.file("big.txt", "x".repeat(3 * 1024 * 1024));
    const text = await zipText(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
    expect(text).toContain("## notes.md\nkept");
    expect(text).not.toContain("big.txt");
  });

  it("an empty file is a dud, not an error", async () => {
    expect(await zipText(new Uint8Array())).toBe("");
  });
});
