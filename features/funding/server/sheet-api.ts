/**
 * The Google Sheet "LoveIQ Funding Radar", owned by ec@ and reached through domain-wide delegation
 * (the cost-watch sheet's way in): read the Radar tab, write it back, and the one-time setup.
 */
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { DRIVE_WRITE_SCOPE, getDelegatedToken } from "@shared/http/google-oauth";

import {
  COLUMNS,
  colLetter,
  HEADERS,
  RADAR_TAB,
  STATUS_OPTIONS,
  viewFormulas,
} from "../logic/sheet";

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
// eslint-disable-next-line no-secrets/no-secrets -- an API query string, not a secret
const RAW = "?valueInputOption=RAW";
export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export const sheetId = () => process.env.FUNDING_SHEET_ID?.trim() || null;
/** Eman's own Sheet: AI, cloud and software credits and perks (`isTech`). Unset = no tech desk. */
export const techSheetId = () => process.env.FUNDING_TECH_SHEET_ID?.trim() || null;
const owner = () => process.env.FUNDING_SHEET_OWNER?.trim() || "ec@loveiq.org";

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

export async function sheetToken(oidcToken?: string | null, scope = SHEETS_SCOPE): Promise<string> {
  const token = await getDelegatedToken(owner(), scope, Date.now(), oidcToken);
  if (!token) throw new Error("google_token_unavailable");
  return token;
}

async function google(url: string, token: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetchWithTimeout(url, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    timeoutMs: 20_000,
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg = (json?.error as { message?: string } | undefined)?.message ?? "";
    throw new Error(`google_${res.status}: ${msg.slice(0, 200)}`);
  }
  return json ?? {};
}

const tabRange = (tab: string, a1: string) => encodeURIComponent(`'${tab}'!${a1}`);

/** A tab as shown (dates in the column's format), header row first. */
export async function readTab(id: string, token: string, tab: string): Promise<string[][]> {
  const json = await google(
    // eslint-disable-next-line no-secrets/no-secrets -- an API query string, not a secret
    `${SHEETS}/${id}/values/${tabRange(tab, "A1:BZ")}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`,
    token
  );
  return ((json.values as string[][] | undefined) ?? []).map((r) => r.map((c) => String(c ?? "")));
}

/** The Radar tab as shown, header row first. */
export const readRadar = (id: string, token: string) => readTab(id, token, RADAR_TAB);

/**
 * A tab rewritten in one call, RAW so a funder's text is never run as a formula. Padded with
 * empty cells over whatever the last write covered, so a shorter list leaves no stale rows and
 * the tab is never blank in between.
 */
export async function writeTab(
  id: string,
  token: string,
  tab: string,
  values: (string | number)[][],
  previous: readonly (readonly unknown[])[]
): Promise<void> {
  const width = Math.max(...values.map((r) => r.length), ...previous.map((r) => r.length));
  const height = Math.max(values.length, previous.length);
  const padded = Array.from({ length: height }, (_, i) => {
    const row = values[i] ?? [];
    return [...row, ...Array(width - row.length).fill("")];
  });
  await google(`${SHEETS}/${id}/values/${tabRange(tab, "A1")}${RAW}`, token, {
    method: "PUT",
    body: { range: `'${tab}'!A1`, majorDimension: "ROWS", values: padded },
  });
}

export const writeRadar = (
  id: string,
  token: string,
  values: (string | number)[][],
  previous: readonly (readonly unknown[])[]
) => writeTab(id, token, RADAR_TAB, values, previous);

/** Make sure a tab exists (added with a bold, frozen header row and set widths when new). */
export async function ensureTab(
  id: string,
  token: string,
  tab: string,
  widths: readonly number[]
): Promise<void> {
  const meta = await google(`${SHEETS}/${id}?fields=sheets.properties`, token);
  const sheets = (meta.sheets as { properties: { title: string } }[]) ?? [];
  if (sheets.some((s) => s.properties.title === tab)) return;
  const added = await google(`${SHEETS}/${id}:batchUpdate`, token, {
    method: "POST",
    body: {
      requests: [
        { addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } },
      ],
    },
  });
  const sheetId =
    (added.replies as { addSheet?: { properties?: { sheetId?: number } } }[] | undefined)?.[0]
      ?.addSheet?.properties?.sheetId ?? null;
  if (sheetId == null) return;
  await google(`${SHEETS}/${id}:batchUpdate`, token, {
    method: "POST",
    body: {
      requests: [
        ...widths.map((w, i) => ({
          updateDimensionProperties: {
            range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 },
            properties: { pixelSize: w },
            fields: "pixelSize",
          },
        })),
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
            cell: {
              userEnteredFormat: {
                backgroundColor: hex("#2b1747"),
                textFormat: { bold: true, foregroundColor: hex("#ffffff") },
              },
            },
            fields: "userEnteredFormat(backgroundColor,textFormat)",
          },
        },
      ],
    },
  });
}

// ---- One-time setup (scripts/funding-admin.ts sheet-setup) -----------------------------------

const HOW_IT_WORKS = [
  "How the Funding Radar works",
  "",
  "Every night it checks funders' own pages for grants, credits, prizes, programmes and perks that fit, or could fit, Applied Psychometrics. Every hour it refreshes this Sheet and the Notion Funding Tracker.",
  "",
  "Radar tab: everything we can or could apply to, soonest deadline first. The other tabs are views of it, except Ruled out (what none of us can apply to, with the reason; type yes in Bring back to return one), Best value (worth per effort, a rough guide) and What unlocks most (the steps that would open the most money).",
  "Your columns (shaded): Your status, Owner, Your notes, Your target date, Applied on. Edit them here or in Notion; the radar keeps them and copies them across within the hour.",
  "Every other column is rewritten each hour, so edits there are lost. Add a column of your own at the end if you need one: it is kept.",
  "To add something the radar missed: type its name in a new row in the Radar tab (leave ID empty). It is picked up within the hour and checked the next night.",
  "Done with something? Set Your status to Submitted, Won, Rejected, Later 2027 or Ruled out and its reminders stop. A funder's reply in our mail (received, approved, rejected) moves Your status by itself, and the morning email tells you.",
  "",
  "Emails: one a day when something is new or a deadline is 14, 7 or 3 days away, and a last call 24 hours before a deadline.",
  "Times are Berlin time. Can we apply? is the radar's reading of the rules; check Why before relying on it.",
  "Check by hand tab: pages the radar cannot read itself (a captcha, a block on robots, a page that needs a browser). Look at them weekly and fill Checked on; Mondays' email reminds you.",
  "AI, cloud and software credits and perks are in Eman's own Sheet, LoveIQ Tech Credits, since 2 December 2026.",
];

const HOW_IT_WORKS_TECH = [
  "How the Tech Credits Sheet works",
  "",
  "Eman's part of the Funding Radar: AI, cloud and software credits and perks (AI model providers, GPU and cloud programmes, startup offers on the tools we use) that fit, or could fit, Applied Psychometrics. Every night the radar checks the providers' own pages; every hour it refreshes this Sheet. Grants, prizes and everything else stay in Ajna's Funding Radar.",
  "",
  "Radar tab: everything we can or could apply to, soonest deadline first. The other tabs are views of it, except Ruled out (what none of us can apply to, with the reason; type yes in Bring back to return one) and Best value (worth per effort, a rough guide).",
  "Your columns (shaded): Your status, Owner, Your notes, Your target date, Applied on. The radar keeps them.",
  "Every other column is rewritten each hour, so edits there are lost. Add a column of your own at the end if you need one: it is kept.",
  "To add something the radar missed: type its name in a new row in the Radar tab (leave ID empty). It is picked up within the hour and checked the next night.",
  "Done with something? Set Your status to Submitted, Won, Rejected, Later 2027 or Ruled out and its reminders stop. A provider's reply in our mail (received, approved, rejected) moves Your status by itself once you have set it to Submitted, and the morning email tells you.",
  "",
  "Emails to Eman: one a day when something is new or a deadline is 14, 7 or 3 days away, and a last call 24 hours before a deadline.",
  "Times are Berlin time. Can we apply? is the radar's reading of the rules; check Why before relying on it.",
];

const cellFormat = (bg: string, bold = false) => ({
  userEnteredFormat: {
    backgroundColor: hex(bg),
    textFormat: { bold },
    wrapStrategy: "WRAP",
    verticalAlignment: "TOP",
  },
});

function hex(h: string) {
  const n = parseInt(h.replace("#", ""), 16);
  return { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 };
}

/** Create the spreadsheet with its tabs (Ajna's, or Eman's tech one); returns its id. */
export async function createSheet(token: string, tech = false): Promise<string> {
  const tabs = [RADAR_TAB, ...viewFormulas(tech).map((v) => v.tab), "How it works"];
  const json = await google(SHEETS, token, {
    method: "POST",
    body: {
      properties: {
        title: tech ? "LoveIQ Tech Credits" : "LoveIQ Funding Radar",
        locale: "en_GB",
        timeZone: "Europe/Berlin",
      },
      sheets: tabs.map((title, index) => ({
        properties: {
          title,
          index,
          gridProperties: {
            frozenRowCount: title === "How it works" ? 0 : 1,
            frozenColumnCount: title === "How it works" ? 0 : 1,
          },
        },
      })),
    },
  });
  return String(json.spreadsheetId);
}

/** Formats, validation, views and the how-to. Safe to run again: it sets, never appends. */
export async function setupSheet(id: string, token: string, tech = false): Promise<void> {
  const meta = await google(
    `${SHEETS}/${id}?fields=sheets.properties,sheets.protectedRanges,sheets.conditionalFormats`,
    token
  );
  const sheets =
    (meta.sheets as {
      properties: { sheetId: number; title: string; gridProperties?: { columnCount?: number } };
      protectedRanges?: { protectedRangeId: number }[];
      conditionalFormats?: unknown[];
    }[]) ?? [];
  const tab = (title: string) => {
    const s = sheets.find((x) => x.properties.title === title);
    if (!s) throw new Error(`sheet_tab_missing: ${title}`);
    return s;
  };
  const radar = tab(RADAR_TAB).properties.sheetId;
  const col = (header: string) => HEADERS.indexOf(header);
  const humanCols = COLUMNS.flatMap((c, i) => (c.human ? [i] : []));
  const range = (sheetId: number, c0: number, c1: number, r0 = 1) => ({
    sheetId,
    startRowIndex: r0,
    startColumnIndex: c0,
    endColumnIndex: c1,
  });

  const requests: unknown[] = [];
  // Room for the radar's columns and a few of hers: a new tab has only A to Z.
  for (const s of sheets) {
    const need = COLUMNS.length + 10;
    if ((s.properties.gridProperties?.columnCount ?? 26) < need) {
      requests.push({
        updateSheetProperties: {
          properties: { sheetId: s.properties.sheetId, gridProperties: { columnCount: need } },
          fields: "gridProperties.columnCount",
        },
      });
    }
  }
  // Start clean: earlier protections and conditional formats of every tab.
  for (const s of sheets) {
    for (const p of s.protectedRanges ?? [])
      requests.push({ deleteProtectedRange: { protectedRangeId: p.protectedRangeId } });
    for (let i = (s.conditionalFormats?.length ?? 0) - 1; i >= 0; i--) {
      requests.push({ deleteConditionalFormatRule: { sheetId: s.properties.sheetId, index: i } });
    }
  }
  const views = viewFormulas(tech);
  for (const sid of [radar, ...views.map((v) => tab(v.tab).properties.sheetId)]) {
    COLUMNS.forEach((c, i) =>
      requests.push({
        updateDimensionProperties: {
          range: { sheetId: sid, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 },
          properties: { pixelSize: c.width },
          fields: "pixelSize",
        },
      })
    );
    requests.push({
      repeatCell: {
        range: {
          sheetId: sid,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: COLUMNS.length,
        },
        cell: cellFormat("#2b1747", true),
        // eslint-disable-next-line no-secrets/no-secrets -- a field mask, not a secret
        fields: "userEnteredFormat(backgroundColor,textFormat,wrapStrategy,verticalAlignment)",
      },
    });
    requests.push({
      repeatCell: {
        range: {
          sheetId: sid,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: COLUMNS.length,
        },
        cell: {
          userEnteredFormat: { textFormat: { bold: true, foregroundColor: hex("#ffffff") } },
        },
        fields: "userEnteredFormat.textFormat",
      },
    });
    requests.push({
      repeatCell: {
        range: {
          sheetId: sid,
          startRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: COLUMNS.length,
        },
        cell: { userEnteredFormat: { wrapStrategy: "CLIP", verticalAlignment: "TOP" } },
        fields: "userEnteredFormat(wrapStrategy,verticalAlignment)",
      },
    });
    // Closing soon: 3 days red, 7 orange, 14 yellow, on the Days left cell.
    const days = colLetter(col("Days left"));
    [
      [3, "#f4c7c3"],
      [7, "#fce8b2"],
      [14, "#fff6d5"],
    ].forEach(([n, color], index) =>
      requests.push({
        addConditionalFormatRule: {
          index,
          rule: {
            ranges: [range(sid, col("Days left"), col("Days left") + 1)],
            booleanRule: {
              condition: {
                type: "CUSTOM_FORMULA",
                values: [{ userEnteredValue: `=AND(ISNUMBER($${days}2), $${days}2<=${n})` }],
              },
              format: { backgroundColor: hex(String(color)), textFormat: { bold: true } },
            },
          },
        },
      })
    );
    // Closed or not eligible: greyed, whole row.
    const open = colLetter(col("Open?"));
    const can = colLetter(col("Can we apply?"));
    requests.push({
      addConditionalFormatRule: {
        index: 3,
        rule: {
          ranges: [range(sid, 0, COLUMNS.length)],
          booleanRule: {
            condition: {
              type: "CUSTOM_FORMULA",
              values: [{ userEnteredValue: `=OR($${open}2="Closed", $${can}2="Not eligible")` }],
            },
            format: { textFormat: { foregroundColor: hex("#9a96a3") } },
          },
        },
      },
    });
  }

  // Radar tab: her columns shaded, a status dropdown, date cells as yyyy-mm-dd.
  for (const i of humanCols) {
    requests.push({
      repeatCell: {
        range: range(radar, i, i + 1),
        cell: { userEnteredFormat: { backgroundColor: hex("#f1ecfb") } },
        fields: "userEnteredFormat.backgroundColor",
      },
    });
  }
  requests.push({
    setDataValidation: {
      range: range(radar, col("Your status"), col("Your status") + 1),
      rule: {
        condition: {
          type: "ONE_OF_LIST",
          values: STATUS_OPTIONS.map((v) => ({ userEnteredValue: v })),
        },
        showCustomUi: true,
        strict: false,
      },
    },
  });
  for (const h of ["Your target date", "Applied on"]) {
    requests.push({
      setDataValidation: {
        range: range(radar, col(h), col(h) + 1),
        rule: {
          condition: { type: "DATE_IS_VALID" },
          inputMessage: "A date, e.g. 2027-01-31",
          strict: false,
        },
      },
    });
    requests.push({
      repeatCell: {
        range: range(radar, col(h), col(h) + 1),
        cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" } } },
        fields: "userEnteredFormat.numberFormat",
      },
    });
  }
  requests.push({
    repeatCell: {
      range: range(radar, col("Value (max €)"), col("Value (max €)") + 1),
      cell: { userEnteredFormat: { numberFormat: { type: "CURRENCY", pattern: "€#,##0" } } },
      fields: "userEnteredFormat.numberFormat",
    },
  });
  // The radar's own columns warn before an edit that the next hour would undo.
  const runs: [number, number][] = [];
  let start = 0;
  for (const i of [...humanCols, COLUMNS.length]) {
    if (i > start) runs.push([start, i]);
    start = i + 1;
  }
  for (const [c0, c1] of runs) {
    requests.push({
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: radar, startRowIndex: 0, startColumnIndex: c0, endColumnIndex: c1 },
          description: "Rewritten by the radar every hour. Edit the shaded columns instead.",
          warningOnly: true,
        },
      },
    });
  }
  for (const v of views) {
    requests.push({
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: tab(v.tab).properties.sheetId },
          description: `${v.note}`,
          warningOnly: true,
        },
      },
    });
  }
  await google(`${SHEETS}/${id}:batchUpdate`, token, { method: "POST", body: { requests } });

  // The views: the Radar header, then the FILTER under it. USER_ENTERED, so they are formulas.
  const last = colLetter(COLUMNS.length - 1);
  await google(`${SHEETS}/${id}/values:batchUpdate`, token, {
    method: "POST",
    body: {
      valueInputOption: "USER_ENTERED",
      data: [
        ...views.flatMap((v) => [
          { range: `'${v.tab}'!A1`, values: [[`=${RADAR_TAB}!A1:${last}1`]] },
          { range: `'${v.tab}'!A2`, values: [[v.formula]] },
        ]),
      ],
    },
  });
  await google(`${SHEETS}/${id}/values/${tabRange("How it works", "A1")}${RAW}`, token, {
    method: "PUT",
    body: {
      range: `'How it works'!A1`,
      majorDimension: "ROWS",
      values: (tech ? HOW_IT_WORKS_TECH : HOW_IT_WORKS).map((l) => [l]),
    },
  });
}

/** Share the file with `email` as an editor, without Google's notification email. */
export async function shareSheet(
  id: string,
  email: string,
  oidcToken?: string | null
): Promise<void> {
  const token = await sheetToken(oidcToken, DRIVE_WRITE_SCOPE);
  await google(
    // eslint-disable-next-line no-secrets/no-secrets -- an API path, not a secret
    `https://www.googleapis.com/drive/v3/files/${id}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
    token,
    { method: "POST", body: { role: "writer", type: "user", emailAddress: email } }
  );
}
