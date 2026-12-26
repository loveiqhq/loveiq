/**
 * Fills libido_blueprint_text with the licensed SESII-W/M and SDI-2 wording from a local JSON file, so the
 * wording never enters this public repo. The file is an array of { key, text, labels } made from Sanjin's
 * spec sheet (Items and Flow), kept outside the repo.
 *
 *   npx tsx scripts/libido-blueprint/load-licensed-text.ts <file.json>
 *
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment (point them at staging or prod).
 */
import { readFileSync } from "node:fs";

interface Row {
  key: string;
  text: string;
  labels: string[] | null;
}

async function main() {
  const [file] = process.argv.slice(2);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!file || !url || !key) {
    console.error(
      "usage: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/libido-blueprint/load-licensed-text.ts <file.json>"
    );
    process.exit(2);
  }
  const rows = JSON.parse(readFileSync(file, "utf8")) as Row[];
  const res = await fetch(`${url}/rest/v1/libido_blueprint_text?on_conflict=key`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() }))),
  });
  if (!res.ok) {
    console.error(`load failed: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  console.log(`loaded ${rows.length} rows into ${new URL(url).host}`);
}

void main();
