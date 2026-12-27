#!/usr/bin/env tsx
/**
 * The Funding Radar's by-hand jobs (features/funding):
 *
 *   npx tsx scripts/funding-admin.ts notion-schema           add the radar's columns to Ajna's Funding Tracker
 *   npx tsx scripts/funding-admin.ts sheet-create <email>    create the Sheet, format it, share it with <email>
 *   npx tsx scripts/funding-admin.ts sheet-setup             apply the formats and views to FUNDING_SHEET_ID again
 *   npx tsx scripts/funding-admin.ts sheet-share <email>     share FUNDING_SHEET_ID with <email>, as an editor
 *   npx tsx scripts/funding-admin.ts tech-sheet-create       create Eman's Tech Credits Sheet (owner ec@) and fill
 *                                                            its Radar tab once; the hourly sync keeps it after that
 *   npx tsx scripts/funding-admin.ts tech-sheet-setup        apply the formats and views to FUNDING_TECH_SHEET_ID again
 *   npx tsx scripts/funding-admin.ts seed <file.json>...     import research findings ("seed": never announced as new)
 *   npx tsx scripts/funding-admin.ts sources <file.json>     add funders' feeds, listing pages and newsletters
 *   npx tsx scripts/funding-admin.ts check-sources           re-read every source now; refresh "Check by hand"
 *   npx tsx scripts/funding-admin.ts review [--all]          re-judge rows against the company facts (no web);
 *                                                            --all: every row, else tonight's slice
 *   npx tsx scripts/funding-admin.ts draft-preview           print the first drafts the next night would write;
 *                                                            nothing is saved
 *   npx tsx scripts/funding-admin.ts link-report             Ajna's pages no row matches yet, with the closest rows
 *   npx tsx scripts/funding-admin.ts link <row-id> <page-id> tie a row to one of Ajna's Notion pages
 *   npx tsx scripts/funding-admin.ts sync                    run the hourly sync now (the first big Notion publish)
 *   npx tsx scripts/funding-admin.ts preview <dir>           write today's two emails, with sample items, to <dir>
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Google steps need
 * GOOGLE_IMPERSONATE_SERVICE_ACCOUNT and GOOGLE_OAUTH_ACCESS_TOKEN (a laptop token:
 * `gcloud auth application-default print-access-token`); Notion steps need NOTION_TOKEN.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dailyEmail, wantsReminders } from "@features/funding/logic/alerts";
import { draftText } from "@features/funding/logic/draft";
import { composeDaily, composeLastCall } from "@features/funding/logic/emails";
import { matchExisting, mergeFinding } from "@features/funding/logic/merge";
import { queryNotionDatabase } from "@features/brain/server/act/notion";
import {
  HUMAN_PROPS,
  instrumentOf,
  linkPages,
  NOTION_DATABASE_ID,
  propText,
  RADAR_PROPS,
  type NotionPage,
} from "@features/funding/logic/notion-map";
import { radarValues } from "@features/funding/logic/sheet";
import {
  isPublicWebUrl,
  isTech,
  parseFindings,
  type OpportunityRow,
} from "@features/funding/logic/types";
import {
  createSheet,
  readRadar,
  setupSheet,
  shareSheet,
  sheetId,
  sheetToken,
  sheetUrl,
  techSheetId,
  writeRadar,
} from "@features/funding/server/sheet-api";
import { collectLeads } from "@features/funding/server/collect";
import {
  addSources,
  insertRow,
  loadRows,
  loadSources,
  loadWatch,
  patchRow,
  patchSource,
} from "@features/funding/server/store";
import { runSync } from "@features/funding/server/sync";
import { DRAFT_IO, runDrafts, runReview } from "@features/funding/server/scout";
import { REVIEW_PER_NIGHT, rowsToReview } from "@features/funding/logic/review";
import { isRuledOut } from "@features/funding/logic/types";

const NOTION = "https://api.notion.com/v1";

async function notion(path: string, method = "GET", body?: unknown) {
  const res = await fetch(`${NOTION}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.NOTION_TOKEN}`,
      "Notion-Version": "2022-06-28",
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`notion ${res.status}: ${String(json.message ?? "")}`);
  return json;
}

/** The radar's columns, by Notion type. "Applied on" is new and Ajna's. */
const NOTION_COLUMNS: Record<string, unknown> = {
  [RADAR_PROPS.id]: { rich_text: {} },
  [RADAR_PROPS.category]: { select: {} },
  [RADAR_PROPS.applyUntil]: { date: {} },
  [RADAR_PROPS.open]: { select: {} },
  [RADAR_PROPS.canApply]: { select: {} },
  [RADAR_PROPS.why]: { rich_text: {} },
  [RADAR_PROPS.unlockedBy]: { rich_text: {} },
  [RADAR_PROPS.fit]: { number: { format: "number" } },
  [RADAR_PROPS.whyFits]: { rich_text: {} },
  [RADAR_PROPS.whatWeGet]: { rich_text: {} },
  [RADAR_PROPS.value]: { number: { format: "euro" } },
  [RADAR_PROPS.whatWeNeed]: { rich_text: {} },
  [RADAR_PROPS.applyHere]: { url: {} },
  [RADAR_PROPS.deadlineNote]: { rich_text: {} },
  [RADAR_PROPS.evidence]: { rich_text: {} },
  [RADAR_PROPS.lastChecked]: { date: {} },
  [RADAR_PROPS.firstSeen]: { date: {} },
  [RADAR_PROPS.latestChange]: { rich_text: {} },
  [HUMAN_PROPS.applied_on]: { date: {} },
};

async function main(): Promise<number> {
  const [cmd, ...args] = process.argv.slice(2);
  const now = new Date();
  switch (cmd) {
    case "notion-schema": {
      const db = await notion(`/databases/${NOTION_DATABASE_ID}`);
      const have = new Set(Object.keys((db.properties as Record<string, unknown>) ?? {}));
      const add = Object.fromEntries(
        Object.entries(NOTION_COLUMNS).filter(([name]) => !have.has(name))
      );
      for (const name of Object.values(HUMAN_PROPS)) {
        if (!have.has(name) && !(name in add))
          console.warn(`Ajna's column "${name}" is missing from the tracker`);
      }
      if (!Object.keys(add).length) {
        console.log("Every radar column exists already.");
        return 0;
      }
      await notion(`/databases/${NOTION_DATABASE_ID}`, "PATCH", { properties: add });
      console.log(`Added: ${Object.keys(add).join(", ")}`);
      return 0;
    }
    case "sheet-create": {
      const share = args[0];
      if (!share) throw new Error("Usage: sheet-create <email to share with>");
      const token = await sheetToken();
      const id = await createSheet(token);
      await setupSheet(id, token);
      await shareSheet(id, share);
      console.log(`Created ${sheetUrl(id)}\nSet FUNDING_SHEET_ID=${id}`);
      return 0;
    }
    case "sheet-share": {
      const id = sheetId();
      if (!id || !args[0]) throw new Error("Usage: FUNDING_SHEET_ID=... sheet-share <email>");
      await shareSheet(id, args[0]);
      console.log(`Shared ${sheetUrl(id)} with ${args[0]} (no notification email)`);
      return 0;
    }
    case "tech-sheet-create": {
      // Owned by ec@ (FUNDING_SHEET_OWNER), who is Eman: nobody to share it with.
      const token = await sheetToken();
      const id = await createSheet(token, true);
      await setupSheet(id, token, true);
      // One fill now, read-only on the table, so the Sheet is not empty until the sync takes over.
      const rows = (await loadRows()).filter(isTech);
      const empty = { headers: [], byId: new Map() };
      await writeRadar(id, token, radarValues(rows, new Date(), empty), await readRadar(id, token));
      console.log(
        `Created ${sheetUrl(id)} with ${rows.length} rows\nSet FUNDING_TECH_SHEET_ID=${id}`
      );
      return 0;
    }
    case "tech-sheet-setup": {
      const id = techSheetId();
      if (!id) throw new Error("FUNDING_TECH_SHEET_ID is not set");
      await setupSheet(id, await sheetToken(), true);
      console.log(`Formatted ${sheetUrl(id)}`);
      return 0;
    }
    case "sheet-setup": {
      const id = sheetId();
      if (!id) throw new Error("FUNDING_SHEET_ID is not set");
      await setupSheet(id, await sheetToken());
      console.log(`Formatted ${sheetUrl(id)}`);
      return 0;
    }
    case "seed": {
      const rows = await loadRows();
      const totals = { added: 0, updated: 0, rejected: 0, failed: 0 };
      for (const file of args) {
        const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
        const list = Array.isArray(raw) ? raw : ((raw as { findings?: unknown }).findings ?? []);
        const { findings, rejected } = parseFindings(list);
        totals.rejected += rejected.length;
        for (const r of rejected) console.warn(`${file} #${r.index}: ${r.reason}`);
        for (const f of findings) {
          try {
            const existing = matchExisting(f, rows);
            const { patch, isNew } = mergeFinding(existing, f, now, "seed");
            // Hidden only when nothing was found at all; a closed or not-eligible programme shows,
            // greyed, so Ajna sees it was checked (her workbook keeps a "Parked & dropped" tab).
            const nothing =
              f.fit_score === 0 && f.eligibility_for_us === "unknown" && f.status === "unknown";
            const active =
              !nothing ||
              Boolean(
                existing?.notion_page_id ||
                (existing?.ajna_status && existing.ajna_status !== "New")
              );
            if (isNew) {
              // The first list is introduced to Ajna in person, not as 300 "new" lines in an email.
              const row = { ...patch, active, alerted_new_at: now.toISOString() };
              await insertRow(row);
              rows.push(row as unknown as OpportunityRow);
              totals.added++;
            } else {
              await patchRow(existing!.id, { ...patch, active });
              Object.assign(existing!, patch, { active });
              totals.updated++;
            }
          } catch (err) {
            totals.failed++;
            console.warn(`${f.id}: ${String(err).slice(0, 200)}`);
          }
        }
      }
      console.log(JSON.stringify(totals));
      return totals.failed ? 1 : 0;
    }
    case "sources": {
      // Funders' feeds, listing pages and newsletters, from a researcher's JSON list.
      const file = args[0];
      if (!file) throw new Error("Usage: sources <file.json>");
      const raw = JSON.parse(readFileSync(file, "utf8")) as {
        url?: string;
        kind?: string;
        geo?: string;
        area?: string;
        language?: string;
        sender_domain?: string | null;
        verified?: boolean;
      }[];
      const rows = raw
        .filter(
          (r) => r.url && (r.kind === "rss" || r.kind === "listing" || r.kind === "newsletter")
        )
        .filter((r) => r.kind === "newsletter" || (r.verified !== false && isPublicWebUrl(r.url!)))
        .map((r) => ({
          url: r.url!,
          kind: r.kind!,
          geo: r.geo ?? null,
          area: r.area ?? null,
          language: r.language ?? null,
          sender: r.sender_domain ?? null,
          added_by: "seed",
        }));
      await addSources(rows);
      console.log(
        `${rows.length} sources offered (${raw.length - rows.length} skipped as unverified or malformed)`
      );
      return 0;
    }
    case "check-sources": {
      // Re-read every funder source now and record what stopped any of them (captcha, blocked,
      // needs a browser, down), so the "Check by hand" list is current without waiting a night.
      const [rows, watch, sources] = await Promise.all([loadRows(), loadWatch(), loadSources()]);
      const c = await collectLeads(rows, watch, new Date(), { sources, maxWatch: 0 });
      for (const u of c.sourceUpdates) await patchSource(u.url, u.patch);
      const blocked = c.sourceUpdates.filter((u) =>
        /^(captcha|blocked|needs a browser|unreachable):/.test(u.patch.last_error ?? "")
      );
      console.log(
        `${c.sourceUpdates.length} sources read, ${blocked.length} need a person: ${blocked.map((u) => `${u.url} (${u.patch.last_error})`).join("; ")}`
      );
      return 0;
    }
    case "review": {
      // The relevance review by hand: rows re-judged against FUNDING_COMPANY_PROFILE (or the
      // public profile), without the web. Needs BRAIN_LLM_CLI (the claude binary).
      const rows = await loadRows();
      const slice = process.argv.includes("--all") ? rows : rowsToReview(rows, REVIEW_PER_NIGHT);
      const before = new Set(rows.filter(isRuledOut).map((r) => r.id));
      const c = await runReview(new Date(), slice);
      const out = slice.filter((r) => isRuledOut(r) && !before.has(r.id));
      console.log(JSON.stringify(c));
      for (const r of out) console.log(`ruled out: ${r.name} | ${r.eligibility_reason ?? ""}`);
      return c.failed && !c.reviewed ? 1 : 0;
    }
    case "draft-preview": {
      // A dry run of the night's grant drafts: the same reading and the same model, printed and not
      // saved. Works before the draft columns exist. Needs BRAIN_LLM_CLI and LOVEIQ_MCP_TOKEN.
      const rows = (await loadRows()).map((r) => ({ ...r, draft: r.draft ?? null }));
      const c = await runDrafts(now, rows, {
        ...DRAFT_IO,
        save: async (id, blocks) => console.log(`===== ${id}\n\n${draftText(blocks)}\n`),
      });
      console.log(`${JSON.stringify(c)} (a dry run: nothing was saved)`);
      return c.failed.length ? 1 : 0;
    }
    case "link-report": {
      // Ajna's pages the radar cannot tie to a row by name or page, with the closest rows.
      const rows = await loadRows();
      const pages = (await queryNotionDatabase(NOTION_DATABASE_ID, {
        maxRows: 3000,
      })) as unknown as NotionPage[];
      const linked = linkPages(rows, pages);
      const words = (s: string) =>
        new Set(
          s
            .toLowerCase()
            .normalize("NFKD")
            .replace(/[^a-z0-9 ]+/g, " ")
            .split(/\s+/)
            .filter((w) => w.length > 2)
        );
      for (const p of linked.orphans) {
        const name = instrumentOf(p) ?? "";
        const w = words(`${name} ${propText(p.properties.Source) ?? ""}`);
        const scored = rows
          .map((r) => {
            const rw = words(`${r.name} ${r.funder ?? ""} ${r.source_url ?? ""}`);
            const both = [...w].filter((x) => rw.has(x)).length;
            return { r, score: both / Math.max(1, Math.min(w.size, rw.size)) };
          })
          .filter((x) => x.score > 0.3)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3);
        console.log(`\n${p.id}  "${name}"  ${propText(p.properties.Source) ?? ""}`);
        for (const { r, score } of scored)
          console.log(`   ${score.toFixed(2)}  ${r.id}  "${r.name}"`);
      }
      console.log(
        `\nlinked now: ${linked.pageFor.size}, unmatched pages: ${linked.orphans.length}`
      );
      return 0;
    }
    case "link": {
      const [rowId, pageId] = args;
      if (!rowId || !pageId) throw new Error("Usage: link <row-id> <page-id>");
      await patchRow(rowId, { notion_page_id: pageId });
      console.log(`Linked ${rowId} to ${pageId}`);
      return 0;
    }
    case "sync": {
      const result = await runSync({ deadline: Date.now() + 15 * 60_000 });
      console.log(JSON.stringify(result, null, 2));
      return result.ok ? 0 : 1;
    }
    case "preview": {
      // Today's emails by the real rules; "new" as if nothing had been announced yet.
      const dir = args[0];
      if (!dir) throw new Error("Usage: preview <dir>");
      const rows = (await loadRows()).map((r) => ({ ...r, alerted_new_at: null }));
      const daily = dailyEmail(rows, now);
      const links = {
        sheetUrl: sheetId() ? sheetUrl(sheetId()!) : null,
        notionUrl: `https://www.notion.so/${NOTION_DATABASE_ID.replace(/-/g, "")}`,
        siteUrl: "https://www.loveiq.org",
      };
      mkdirSync(dir, { recursive: true });
      if (daily) {
        const e = composeDaily(
          { newItems: daily.newItems.slice(0, 5), closing: daily.closing },
          links,
          now
        );
        writeFileSync(join(dir, "daily.html"), e.html);
        writeFileSync(join(dir, "daily.txt"), `${e.subject}\n\n${e.text}`);
        console.log(`${e.subject} (new shown: 5 of ${daily.newItems.length})`);
      }
      // The next last call due, whenever it falls.
      const next = rows
        .filter(
          (r) =>
            r.deadline_at && Date.parse(r.deadline_at) > now.getTime() && wantsReminders(r, now)
        )
        .sort((a, b) => Date.parse(a.deadline_at!) - Date.parse(b.deadline_at!))[0];
      if (next) {
        const at = new Date(Date.parse(next.deadline_at!) - 20 * 3_600_000);
        const e = composeLastCall([next], links, at);
        writeFileSync(join(dir, "last-call.html"), e.html);
        writeFileSync(join(dir, "last-call.txt"), `${e.subject}\n\n${e.text}`);
        console.log(`${e.subject} (sent ${at.toISOString()})`);
      }
      console.log(`Written to ${dir}`);
      return 0;
    }
    default:
      console.error(
        "Usage: npx tsx scripts/funding-admin.ts notion-schema|sheet-create <email>|sheet-setup|tech-sheet-create|tech-sheet-setup|seed <file>...|link <row> <page>|sync|preview <dir>"
      );
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
);
