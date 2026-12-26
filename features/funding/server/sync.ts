/**
 * The hourly sync (Vercel cron /api/cron/funding-sync): Ajna's edits in the Sheet and in Notion are
 * taken in, both are rewritten from funding_opportunity, and the emails go out. Then Eman's desk:
 * AI, cloud and software credits and perks (`isTech`) in his own Sheet and emails, without Notion.
 *
 * Order matters. The Sheet is read and rewritten within seconds, before the slower Notion writes,
 * so an edit she makes during a run is not overwritten. What both surfaces were last given
 * (published_human) moves on only once both took it, so an edit is never mistaken for an old value.
 */
import {
  appendBlocksOnce,
  archiveNotionPage,
  createDatabaseRow,
  getNotionPage,
  notionPageHasBlocks,
  notionPageHasComments,
  notionSelfId,
  queryNotionDatabase,
  updateNotionPage,
  withNotionDeadline,
} from "@features/brain/server/act/notion";
import { recordNotice } from "@features/brain/server/notice";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import logger from "@shared/observability/logger";

import { dailyEmail, lastCalls } from "../logic/alerts";
import { DRAFT_HEADING } from "../logic/draft";
import { bestValueValues, unlockValues } from "../logic/insights";
import {
  AJNA,
  composeDaily,
  composeLastCall,
  EMAN,
  type Links,
  type Reader,
} from "../logic/emails";
import { asDay, reconcileHuman } from "../logic/human";
import {
  changedProps,
  fillIfEmpty,
  foreignValue,
  onceChanged,
  humanProperties,
  linkPages,
  NOTION_DATABASE_ID,
  radarProperties,
  readHumanProps,
  rowFromPage,
  wantsPage,
  type NotionPage,
} from "../logic/notion-map";
import { berlinDay } from "../logic/scout";
import {
  dueForCheck,
  MANUAL_TAB,
  manualItems,
  manualValues,
  readManualColumns,
} from "../logic/manual";
import {
  extraColumns,
  radarValues,
  readHumanColumns,
  keptBy,
  readBringBack,
  readManualRows,
  RULED_OUT_TAB,
  ruledOutValues,
  BEST_VALUE_TAB,
  UNLOCKS_TAB,
  type Extras,
} from "../logic/sheet";
import {
  HUMAN_KEYS,
  isRuledOut,
  isTech,
  slugId,
  type HumanFields,
  type OpportunityRow,
} from "../logic/types";
import { sendFundingEmail, alertRecipients } from "./email";
import {
  ensureTab,
  readRadar,
  readTab,
  sheetId,
  sheetToken,
  sheetUrl,
  techSheetId,
  writeRadar,
  writeTab,
} from "./sheet-api";
import {
  dailyEmailSent,
  finishRun,
  insertRow,
  loadManual,
  loadRows,
  loadSources,
  loadWatch,
  patchRow,
  saveManual,
  startRun,
  type ManualRow,
  type SourceRow,
} from "./store";

const notionUrl = `https://www.notion.so/${NOTION_DATABASE_ID.replace(/-/g, "")}`;

/** The daily email goes between these Berlin hours, once a day. */
const DAILY_FROM_HOUR = 8;
const DAILY_UNTIL_HOUR = 20;

const berlinHour = (now: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      hour12: false,
    }).format(now)
  );

const humanOf = (r: OpportunityRow): HumanFields =>
  Object.fromEntries(HUMAN_KEYS.map((k) => [k, r[k] ?? null])) as unknown as HumanFields;

const sameHuman = (a: Partial<HumanFields>, b: HumanFields) =>
  HUMAN_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));

export interface SyncResult {
  ok: boolean;
  counts: Record<string, unknown>;
  errors: string[];
}

export async function runSync(opts: {
  now?: Date;
  oidcToken?: string | null;
  /** Epoch ms by which the run must stop starting Notion writes. */
  deadline: number;
}): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const runId = await startRun("sync");
  const counts: Record<string, unknown> = {};
  const errors: string[] = [];
  const outOfTime = () => Date.now() > opts.deadline;
  // Eman's rows (`isTech`) leave Ajna's surfaces only while his Sheet exists, so a missing
  // FUNDING_TECH_SHEET_ID never loses them: everything simply stays hers, as before.
  const split = Boolean(techSheetId());
  const eman = (r: OpportunityRow) => split && isTech(r);
  try {
    const rows = await loadRows();
    const taken = new Set(rows.map((r) => r.id));

    // ---- Read both surfaces --------------------------------------------------------------------
    const id = sheetId();
    let sheet: { token: string; values: string[][] } | null = null;
    if (id) {
      try {
        const token = await sheetToken(opts.oidcToken);
        sheet = { token, values: await readRadar(id, token) };
      } catch (err) {
        errors.push(`sheet read: ${String(err).slice(0, 200)}`);
      }
    }
    let pages: NotionPage[] | null = null;
    const notionOn = Boolean(process.env.NOTION_TOKEN?.trim());
    if (notionOn) {
      try {
        pages = (await queryNotionDatabase(NOTION_DATABASE_ID, {
          maxRows: 3000,
          isOutOfTime: outOfTime,
        })) as unknown as NotionPage[];
      } catch (err) {
        errors.push(`notion read: ${String(err).slice(0, 200)}`);
      }
    }

    // ---- What Ajna added by hand becomes a row -------------------------------------------------
    const extras: Extras = sheet ? extraColumns(sheet.values) : { headers: [], byId: new Map() };
    let imported = 0;
    if (sheet) {
      for (const m of readManualRows(sheet.values)) {
        const base = slugId(m.name) || "item";
        let rid = base.length >= 3 ? base : `${base}-ajna`;
        for (let n = 2; taken.has(rid); n++) rid = `${base}-${n}`;
        // A date she typed that is not one is left out rather than failing the whole row.
        const human = {
          ...m.human,
          our_deadline: asDay(m.human.our_deadline) ?? null,
          applied_on: asDay(m.human.applied_on) ?? null,
        };
        const row = {
          id: rid,
          name: m.name,
          category: "other",
          source_url: m.url,
          discovered_via: "ajna (sheet)",
          ...human,
          first_seen_at: now.toISOString(),
          alerted_new_at: now.toISOString(),
          published_human: human,
        };
        try {
          await insertRow(row);
          taken.add(rid);
          rows.push({ ...row, active: true, change_log: [] } as unknown as OpportunityRow);
          extras.byId.set(rid, m.extra);
          imported++;
        } catch (err) {
          errors.push(`sheet import "${m.name}": ${String(err).slice(0, 120)}`);
        }
      }
    }
    const linked = pages ? linkPages(rows, pages) : null;
    if (linked) {
      for (const p of linked.orphans) {
        const row = rowFromPage(p, taken, now);
        try {
          await insertRow({ ...row, published_human: readHumanProps(p) });
          taken.add(String(row.id));
          const full = {
            ...row,
            published_human: readHumanProps(p),
            active: true,
            change_log: [],
          } as unknown as OpportunityRow;
          rows.push(full);
          linked.pageFor.set(full.id, p);
          imported++;
        } catch (err) {
          errors.push(`notion import "${String(row.name)}": ${String(err).slice(0, 120)}`);
        }
      }
      for (const [rid, pid] of linked.newLinks) {
        await patchRow(rid, { notion_page_id: pid }).catch((err) =>
          errors.push(`link ${rid}: ${String(err).slice(0, 120)}`)
        );
        const r = rows.find((x) => x.id === rid);
        if (r) r.notion_page_id = pid;
      }
    }
    counts.imported = imported;

    // ---- Ajna's edits, from either surface -----------------------------------------------------
    const fromSheet = sheet ? readHumanColumns(sheet.values) : new Map<string, HumanFields>();
    let edited = 0;
    const conflicts: string[] = [];
    for (const r of rows) {
      const page = linked?.pageFor.get(r.id);
      // A tech row's columns are Eman's, in his Sheet: neither a page left in her Notion nor an old
      // line in her Sheet (one her last write could not remove) speaks for it, or a stale value
      // would undo his edit. Each desk reads only the rows it holds now.
      const result = reconcileHuman(
        r,
        sheet && !eman(r) ? fromSheet.get(r.id) : undefined,
        page && !eman(r) ? readHumanProps(page) : undefined
      );
      conflicts.push(...result.conflicts.map((c) => `${r.id} ${c}`));
      if (!result.edited) continue;
      // Her edit makes the row hers: shown again if the radar had hidden it, and it counts this
      // very hour (a ruled-out row's page is never trashed after it).
      const mark = {
        human_updated_at: now.toISOString(),
        human_source: result.source,
        active: true,
      };
      try {
        await patchRow(r.id, { ...result.human, ...mark });
        Object.assign(r, result.human, mark);
        edited++;
      } catch (err) {
        errors.push(`edit ${r.id}: ${String(err).slice(0, 120)}`);
      }
    }
    counts.edited = edited;
    if (conflicts.length) counts.conflicts = conflicts.slice(0, 10);

    // ---- "Bring back" on the Ruled out tab: she disagrees with the radar, so the row is hers ----
    let ruledShown: string[][] | null = null;
    if (id && sheet) {
      try {
        await ensureTab(id, sheet.token, RULED_OUT_TAB, [360, 240, 560, 360, 160, 240]);
        ruledShown = await readTab(id, sheet.token, RULED_OUT_TAB);
        let back = 0;
        for (const rid of readBringBack(ruledShown)) {
          const r = rows.find((x) => x.id === rid);
          if (!r || eman(r) || !isRuledOut(r)) continue;
          const mark = { human_updated_at: now.toISOString(), human_source: "sheet", active: true };
          await patchRow(r.id, mark);
          Object.assign(r, mark);
          back++;
        }
        if (back) counts.brought_back = back;
      } catch (err) {
        ruledShown = null;
        errors.push(`ruled out read: ${String(err).slice(0, 150)}`);
      }
    }

    // ---- The Sheet, right away -----------------------------------------------------------------
    // Hers: everything but the credits and perks, which are Eman's (his desk, below).
    const ajnaRows = () => rows.filter((r) => !eman(r));
    let sheetWritten = !id;
    if (id && sheet) {
      try {
        await writeRadar(id, sheet.token, radarValues(ajnaRows(), now, extras), sheet.values);
        sheetWritten = true;
      } catch (err) {
        errors.push(`sheet write: ${String(err).slice(0, 200)}`);
      }
    }

    // ---- "Check by hand": what the radar cannot read itself, for a person ----------------------
    let manualDue = 0;
    if (id && sheet) {
      try {
        const m = await checkByHand(id, sheet.token, await loadSources(), ajnaRows(), now);
        manualDue = m.due;
        counts.manual = m;
      } catch (err) {
        errors.push(`check by hand: ${String(err).slice(0, 150)}`);
      }
      // "Best value" and "What unlocks most": what the list adds up to (read-only for her).
      for (const [tab, values, widths] of [
        [
          BEST_VALUE_TAB,
          bestValueValues(ajnaRows(), now),
          [360, 150, 110, 110, 80, 110, 140, 120, 320, 220],
        ],
        [UNLOCKS_TAB, unlockValues(ajnaRows(), now), [300, 140, 160, 160, 640]],
      ] as const) {
        try {
          await ensureTab(id, sheet.token, tab, [...widths]);
          await writeTab(id, sheet.token, tab, values, await readTab(id, sheet.token, tab));
        } catch (err) {
          errors.push(`${tab}: ${String(err).slice(0, 150)}`);
        }
      }
      // "Ruled out": the radar's verdicts and why. Not written when it could not be read, so a
      // "Bring back" she typed is never wiped unread.
      if (ruledShown) {
        try {
          const values = ruledOutValues(ajnaRows(), keptBy(extras));
          await writeTab(id, sheet.token, RULED_OUT_TAB, values, ruledShown);
          counts.ruled_out = values.length - 1;
        } catch (err) {
          errors.push(`ruled out: ${String(err).slice(0, 150)}`);
        }
      }
    }

    // ---- Notion, row by row, within the time left ----------------------------------------------
    const notionDone = new Set<string>();
    let created = 0;
    let updated = 0;
    let archived = 0;
    let drafted = 0;
    if (linked) {
      await withNotionDeadline(opts.deadline, async () => {
        // What a ruled-out row's page says about people, read fresh just before deciding:
        // "radar" (only the radar has written it: to the trash), "person" (someone worked on it:
        // the row is theirs from now on, back on the Radar), "unsure" (kept, nothing changes).
        // A person's earlier edit can hide behind the radar's later one in last_edited_by, so
        // the page itself is what proves it (security review, 29 Nov 2026).
        const self = await notionSelfId().catch(() => "");
        const kept = keptBy(extras);
        const verdict = async (pageId: string, r: OpportunityRow) => {
          if (!self) return "unsure";
          const p = (await getNotionPage(pageId)) as unknown as NotionPage;
          if (p.archived || p.in_trash || p.created_by?.id !== self) return "unsure";
          if (p.last_edited_by?.id !== self || foreignValue(p)) return "person";
          if (onceChanged(p, r)) return "unsure";
          if (await notionPageHasBlocks(p.id)) return "person";
          const commented = await notionPageHasComments(p.id).catch(() => null);
          return commented === null ? "unsure" : commented ? "person" : "radar";
        };
        for (const r of rows) {
          if (outOfTime()) break;
          const page = linked.pageFor.get(r.id);
          try {
            if (eman(r)) {
              // Eman's now (2 Dec 2026): no page in her tracker. A page only the radar ever wrote
              // goes to the trash (30 days); one a person worked on stays as it was, not updated.
              if (page && (await verdict(page.id, r)) === "radar") {
                await archiveNotionPage(page.id);
                await patchRow(r.id, { notion_page_id: null });
                r.notion_page_id = null;
                archived++;
              }
              notionDone.add(r.id);
              continue;
            }
            const v = page && isRuledOut(r) && !kept(r) ? await verdict(page.id, r) : null;
            if (v === "person") {
              const mark = {
                human_updated_at: now.toISOString(),
                human_source: "notion",
                active: true,
              };
              await patchRow(r.id, mark);
              Object.assign(r, mark);
              counts.notion_worked_on = Number(counts.notion_worked_on ?? 0) + 1;
            }
            if (page && v === "radar") {
              // Ruled out, and its page is still the radar's own: to the trash (30 days in
              // Notion), so her tracker holds only what we can apply to.
              await archiveNotionPage(page.id);
              await patchRow(r.id, { notion_page_id: null });
              r.notion_page_id = null;
              archived++;
              notionDone.add(r.id);
            } else if (page) {
              const desired = {
                ...radarProperties(r, now),
                ...humanProperties(humanOf(r)),
                ...fillIfEmpty(r, page),
              };
              const diff = changedProps(desired, page);
              if (Object.keys(diff).length) {
                await updateNotionPage(page.id, diff);
                updated++;
              }
              notionDone.add(r.id);
              // The first draft of its application (logic/draft.ts): once, then it is a person's.
              if (r.draft) {
                await appendBlocksOnce(page.id, DRAFT_HEADING, JSON.parse(r.draft));
                const done = { draft: null, draft_published_at: now.toISOString() };
                await patchRow(r.id, done);
                Object.assign(r, done);
                drafted++;
              }
            } else if ((wantsPage(r, now) || r.draft) && !r.notion_page_id) {
              const pid = await createDatabaseRow(NOTION_DATABASE_ID, {
                Instrument: { title: [{ type: "text", text: { content: r.name.slice(0, 2000) } }] },
                ...radarProperties(r, now),
                ...humanProperties(humanOf(r)),
                ...fillIfEmpty(r, null),
              });
              await patchRow(r.id, { notion_page_id: pid });
              r.notion_page_id = pid;
              created++;
              notionDone.add(r.id);
            } else {
              // Hidden, closed, not for us, or its page was deleted in Notion (her call).
              notionDone.add(r.id);
            }
          } catch (err) {
            errors.push(`notion ${r.id}: ${String(err).slice(0, 150)}`);
          }
        }
      }).catch((err) => errors.push(`notion: ${String(err).slice(0, 150)}`));
    }
    counts.notion_created = created;
    counts.notion_updated = updated;
    counts.notion_archived = archived;
    counts.drafts_published = drafted;
    counts.drafts_waiting = rows.filter((r) => r.draft).length;

    // ---- What both surfaces now show -----------------------------------------------------------
    if (sheetWritten) {
      for (const r of rows) {
        if (eman(r)) continue; // Eman's desk publishes these, after his Sheet.
        // Notion on but not written for this row (unreadable, or out of time): keep the old base,
        // or next hour her Notion value would look like an edit and undo the Sheet's.
        if (notionOn && !notionDone.has(r.id)) continue;
        const human = humanOf(r);
        if (sameHuman(r.published_human ?? {}, human)) continue;
        await patchRow(r.id, { published_human: human, published_at: now.toISOString() }).catch(
          (err) => errors.push(`published ${r.id}: ${String(err).slice(0, 120)}`)
        );
        r.published_human = human;
      }
    }

    // ---- Emails and the Jarvis notice ----------------------------------------------------------
    const links: Links = {
      sheetUrl: id ? sheetUrl(id) : null,
      notionUrl,
      siteUrl: getEmailSiteUrl(),
    };
    await deskEmails({
      live: rows.filter((r) => r.active && !eman(r)),
      links,
      now,
      to: alertRecipients(),
      reader: AJNA,
      dailyKey: "daily_email",
      manualDue,
      notice: true,
      c: counts,
      counts,
      errors,
    });

    // ---- Eman's desk ---------------------------------------------------------------------------
    await syncTechDesk({ rows, taken, now, oidcToken: opts.oidcToken, counts, errors });

    counts.rows = rows.length;
    return { ok: errors.length === 0, counts, errors };
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    logger.error({ err }, "funding sync failed");
    return { ok: false, counts, errors };
  } finally {
    await finishRun(runId, errors.length === 0, counts, errors.join(" | ") || undefined).catch(
      () => {}
    );
  }
}

/**
 * One Sheet's "Check by hand" tab: the person's columns (Checked on, Notes) come in, the list goes
 * out. Ajna's lists the funder sources and her programme pages; Eman's only his programme pages.
 */
async function checkByHand(
  id: string,
  token: string,
  sources: SourceRow[],
  rows: OpportunityRow[],
  now: Date
): Promise<{ items: number; due: number; edits: number }> {
  const [watch, keptRows] = await Promise.all([loadWatch(), loadManual()]);
  await ensureTab(id, token, MANUAL_TAB, [320, 360, 260, 360, 100, 120, 300]);
  const shown = await readTab(id, token, MANUAL_TAB);
  const kept = new Map(keptRows.map((r) => [r.url, { checked_on: r.checked_on, note: r.note }]));
  const edits: ManualRow[] = [];
  for (const [url, v] of readManualColumns(shown)) {
    const prev = kept.get(url);
    const day = asDay(v.checked_on);
    // A date the person typed that is not one keeps the last good one.
    const checked_on = day === undefined ? (prev?.checked_on ?? null) : day;
    if ((prev?.checked_on ?? null) !== checked_on || (prev?.note ?? null) !== v.note) {
      edits.push({ url, checked_on, note: v.note });
      kept.set(url, { checked_on, note: v.note });
    }
  }
  await saveManual(edits);
  const items = manualItems(sources, watch, rows, kept);
  await writeTab(id, token, MANUAL_TAB, manualValues(items), shown);
  return { items: items.length, due: dueForCheck(items, now).length, edits: edits.length };
}

/** One desk's emails: last calls any hour, the daily email between 08:00 and 20:00 Berlin. */
async function deskEmails(o: {
  live: OpportunityRow[];
  links: Links;
  now: Date;
  to: string[];
  reader: Reader;
  dailyKey: "daily_email" | "tech_daily_email";
  manualDue: number;
  /** Ajna's desk also leaves the day's Jarvis notice. */
  notice: boolean;
  /** Where this desk's counts go (Ajna's: the run's own; Eman's: counts.tech). */
  c: Record<string, unknown>;
  counts: Record<string, unknown>;
  errors: string[];
}): Promise<void> {
  const { live, links, now, to, reader, c, errors } = o;
  const tag = reader === AJNA ? "" : "tech ";
  const due = lastCalls(live, now);
  if (due.length && to.length) {
    try {
      await sendFundingEmail(composeLastCall(due, links, now, reader), to);
      for (const r of due) {
        await patchRow(r.id, {
          deadline_bucket_sent: 1,
          deadline_alert_for: r.deadline_at,
          deadline_alert_at: now.toISOString(),
        });
      }
      c.last_calls = due.map((r) => r.id);
    } catch (err) {
      errors.push(`${tag}last call email: ${String(err).slice(0, 200)}`);
    }
  }

  const hour = berlinHour(now);
  const day = berlinDay(now);
  if (hour < DAILY_FROM_HOUR || hour >= DAILY_UNTIL_HOUR) return;
  if (await dailyEmailSent(day, o.dailyKey)) return;
  const daily = dailyEmail(live, now);
  // Mondays also remind of the pages only a person can check.
  const monday =
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "short" }).format(
      now
    ) === "Mon";
  const email =
    monday && o.manualDue > 0
      ? { ...(daily ?? { newItems: [], closing: [] }), manualDue: o.manualDue }
      : daily;
  if (!email) return;
  const closing = email.closing.filter((x) => !email.newItems.some((n) => n.id === x.row.id));
  if (o.notice) {
    const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
    await recordNotice({
      kind: "funding-radar",
      headline: `Funding radar: ${email.newItems.length} new, ${n(closing.length, "deadline", "deadlines")} within 14 days${email.manualDue ? `, ${n(email.manualDue, "page", "pages")} to check by hand` : ""}`,
      detail: [
        ...closing.map(
          (x) =>
            `Closing: ${x.row.name}, ${x.row.deadline_at?.slice(0, 10)} (${x.bucket} days or less)`
        ),
        ...(email.replies ?? []).map(
          (x) =>
            `Funder reply: ${x.row.name}: ${x.change.field} ${x.change.from ?? ""} → ${x.change.to} (${x.change.via})`
        ),
        ...email.newItems
          .slice(0, 15)
          .map((r) => `New: ${r.name} (${r.funder ?? "?"}), fit ${r.fit_score ?? "?"}/10`),
      ].join("\n"),
      evidence: links.sheetUrl ?? links.notionUrl ?? undefined,
    });
  }
  if (!to.length) return;
  try {
    await sendFundingEmail(composeDaily(email, links, now, reader), to);
    for (const r of email.newItems) await patchRow(r.id, { alerted_new_at: now.toISOString() });
    for (const r of email.targets ?? []) await patchRow(r.id, { target_alert_for: r.our_deadline });
    for (const r of email.nudges ?? []) await patchRow(r.id, { nudged_at: now.toISOString() });
    for (const id of new Set((email.replies ?? []).map((x) => x.row.id)))
      await patchRow(id, { status_alerted_at: now.toISOString() });
    for (const x of email.closing) {
      await patchRow(x.row.id, {
        deadline_bucket_sent: x.bucket,
        deadline_alert_for: x.row.deadline_at,
        deadline_alert_at: now.toISOString(),
      });
    }
    o.counts[o.dailyKey] = day;
    c.daily_items = {
      new: email.newItems.length,
      closing: closing.length,
      targets: email.targets?.length ?? 0,
      nudges: email.nudges?.length ?? 0,
    };
  } catch (err) {
    errors.push(`${tag}daily email: ${String(err).slice(0, 200)}`);
  }
}

/**
 * Eman's desk (2 Dec 2026): AI, cloud and software credits and perks (`isTech`) in his own Sheet
 * (FUNDING_TECH_SHEET_ID) and emails (FUNDING_TECH_ALERT_TO). The same rules as Ajna's Sheet,
 * without Notion: his edits and additions come in, the Sheet is rewritten, then the emails.
 * Unset FUNDING_TECH_SHEET_ID = no desk at all.
 */
export async function syncTechDesk(o: {
  rows: OpportunityRow[];
  taken: Set<string>;
  now: Date;
  oidcToken?: string | null;
  counts: Record<string, unknown>;
  errors: string[];
}): Promise<void> {
  const { rows, taken, now, counts, errors } = o;
  const id = techSheetId();
  if (!id) return;
  const c: Record<string, unknown> = {};
  counts.tech = c;
  let token: string;
  let values: string[][];
  try {
    token = await sheetToken(o.oidcToken);
    values = await readRadar(id, token);
  } catch (err) {
    errors.push(`tech sheet read: ${String(err).slice(0, 200)}`);
    return;
  }

  // His additions (a row without an ID) become rows on his desk, checked the next night.
  const extras = extraColumns(values);
  let imported = 0;
  for (const m of readManualRows(values)) {
    const base = slugId(m.name) || "item";
    let rid = base.length >= 3 ? base : `${base}-eman`;
    for (let n = 2; taken.has(rid); n++) rid = `${base}-${n}`;
    const human = {
      ...m.human,
      our_deadline: asDay(m.human.our_deadline) ?? null,
      applied_on: asDay(m.human.applied_on) ?? null,
    };
    const row = {
      id: rid,
      name: m.name,
      category: "cloud_ai_credits",
      source_url: m.url,
      discovered_via: "eman (sheet)",
      ...human,
      first_seen_at: now.toISOString(),
      alerted_new_at: now.toISOString(),
      published_human: human,
    };
    try {
      await insertRow(row);
      taken.add(rid);
      rows.push({ ...row, active: true, change_log: [] } as unknown as OpportunityRow);
      extras.byId.set(rid, m.extra);
      imported++;
    } catch (err) {
      errors.push(`tech sheet import "${m.name}": ${String(err).slice(0, 120)}`);
    }
  }
  c.imported = imported;

  // His edits.
  const fromSheet = readHumanColumns(values);
  let edited = 0;
  for (const r of rows) {
    if (!isTech(r)) continue;
    const result = reconcileHuman(r, fromSheet.get(r.id), undefined);
    if (!result.edited) continue;
    const mark = { human_updated_at: now.toISOString(), human_source: result.source, active: true };
    try {
      await patchRow(r.id, { ...result.human, ...mark });
      Object.assign(r, result.human, mark);
      edited++;
    } catch (err) {
      errors.push(`tech edit ${r.id}: ${String(err).slice(0, 120)}`);
    }
  }
  c.edited = edited;

  // "Bring back" on his Ruled out tab.
  let ruledShown: string[][] | null = null;
  try {
    await ensureTab(id, token, RULED_OUT_TAB, [360, 240, 560, 360, 160, 240]);
    ruledShown = await readTab(id, token, RULED_OUT_TAB);
    for (const rid of readBringBack(ruledShown)) {
      const r = rows.find((x) => x.id === rid);
      if (!r || !isTech(r) || !isRuledOut(r)) continue;
      const mark = { human_updated_at: now.toISOString(), human_source: "sheet", active: true };
      await patchRow(r.id, mark);
      Object.assign(r, mark);
    }
  } catch (err) {
    ruledShown = null;
    errors.push(`tech ruled out read: ${String(err).slice(0, 150)}`);
  }

  // His Sheet, then the tabs that add it up.
  const mine = rows.filter(isTech);
  let written = false;
  try {
    await writeRadar(id, token, radarValues(mine, now, extras), values);
    written = true;
  } catch (err) {
    errors.push(`tech sheet write: ${String(err).slice(0, 200)}`);
  }
  let manualDue = 0;
  try {
    const m = await checkByHand(id, token, [], mine, now);
    manualDue = m.due;
    c.manual = m;
  } catch (err) {
    errors.push(`tech check by hand: ${String(err).slice(0, 150)}`);
  }
  try {
    const widths = [360, 150, 110, 110, 80, 110, 140, 120, 320, 220];
    await ensureTab(id, token, BEST_VALUE_TAB, widths);
    await writeTab(
      id,
      token,
      BEST_VALUE_TAB,
      bestValueValues(mine, now),
      await readTab(id, token, BEST_VALUE_TAB)
    );
  } catch (err) {
    errors.push(`tech ${BEST_VALUE_TAB}: ${String(err).slice(0, 150)}`);
  }
  if (ruledShown) {
    try {
      const shown = ruledOutValues(mine, keptBy(extras));
      await writeTab(id, token, RULED_OUT_TAB, shown, ruledShown);
      c.ruled_out = shown.length - 1;
    } catch (err) {
      errors.push(`tech ruled out: ${String(err).slice(0, 150)}`);
    }
  }

  // What his Sheet now shows is the base his next edit is measured against.
  if (written) {
    for (const r of mine) {
      const human = humanOf(r);
      if (sameHuman(r.published_human ?? {}, human)) continue;
      await patchRow(r.id, { published_human: human, published_at: now.toISOString() }).catch(
        (err) => errors.push(`tech published ${r.id}: ${String(err).slice(0, 120)}`)
      );
      r.published_human = human;
    }
  }
  c.rows = mine.length;

  await deskEmails({
    live: mine.filter((r) => r.active),
    links: { sheetUrl: sheetUrl(id), notionUrl: null, siteUrl: getEmailSiteUrl() },
    now,
    to: alertRecipients("FUNDING_TECH_ALERT_TO"),
    reader: EMAN,
    dailyKey: "tech_daily_email",
    manualDue,
    notice: false,
    c,
    counts,
    errors,
  });
}
