import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import {
  DRIVE_SCOPE,
  getDelegatedToken,
  getGoogleAccessToken,
  googleCredentialShape,
  isGoogleConfigured,
} from "@shared/http/google-oauth";
import logger from "@shared/observability/logger";
import { isStaffEmail } from "@shared/env/staff-email";
import { supabaseFetch } from "@features/admin/server/supabase";
import {
  TEAM_EXPORT_OWNER,
  TEAM_FILE_TAG,
  TEAM_FOLDER_TAG,
} from "@features/admin/server/team-export";
import { splitBody } from "./notion";
import { looksLikeWhatsAppExport, whatsappRows } from "./whatsapp";
import { domainMailboxes } from "./gmail";
import {
  chunkPage,
  credentialKind,
  isLegalInstrument,
  MEETING_NOTE_NAME,
  dayOfMoment,
  momentOf,
  recordSweep,
  redactUrlSecrets,
  shouldSweep,
  sweepMissing,
  upsertChunks,
  type BrainRow,
  type IngestResult,
  isJobApplication,
  isRecruitingConversation,
} from "./upsert";

/**
 * Google Drive documents — in practice the Gemini notes written after each call.
 *
 * WHY DRIVE AND NOT GMAIL. The notes arrive as an email, but that email is only a
 * notification: the note itself is a Google Doc, which exports to clean text.
 * Parsing the mail body would mean guessing at HTML that Google can change at any
 * time, for a worse result.
 *
 * SCOPE IS CONTROLLED BY SHARING, NOT BY CONFIGURATION. This indexes every Google
 * Doc the service account can see, and it can see nothing by default — a folder
 * has to be shared with
 * `ga4-reader@loveiq-brain.iam.gserviceaccount.com` as Viewer. That is
 * deliberately the same shape as the Notion integration: the boundary is what
 * somebody chose to share, which is visible and revocable in Drive itself, rather
 * than an env var nobody remembers setting. It also means this file needs no
 * allow-list and cannot silently widen.
 *
 * The credential is the same one GA4 and Search Console use. A service account can
 * only reach USER-owned Drive files through sharing or domain-wide delegation, and
 * sharing is the smaller of the two.
 */

const SOURCE = "drive";
const API = "https://www.googleapis.com/drive/v3";
const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100;
/**
 * How many documents may fail to export before the WALK is called incomplete.
 *
 * Drive was the only source that gave up on the first one: calendar tolerates
 * 10 unreachable calendars and gmail 10 unreadable threads, both counting
 * failures and comparing at the end. Drive called `stop()` inside the catch, so
 * a single permanently-unexportable file marked every run incomplete forever.
 *
 * Measured 2026-09-17: one document — id begins `1bunyq5j`, and the full id is in the
 * ingest logs rather than here because this repository is public — has failed on
 * 224 consecutive runs since 2026-09-08, and drive has not reported a complete
 * walk once in that time — 0 of ~240. The sweep was never affected (it gates on
 * the LISTING, not the fetch), but the source has been reporting degraded for
 * ten days over one file, which is exactly the alert nobody reads any more.
 */
const MAX_TOLERATED_EXPORT_FAILURES = 10;

const MAX_PAGES = 20;

/** Bump when the row SHAPE changes; a mismatch counts as stale. See notion.ts. */
// v3: v1-v2 indexed Google Docs only — 24 call notes out of ~494 readable files on
// the company Drive. Sheets, markdown, CSV, JSON and Word documents were invisible.
// v4: v3 read only the FIRST TAB of every spreadsheet, because it exported them as
// csv and csv holds one table. 40 spreadsheets were indexed that way. Without this
// bump the fix is inert on all of them: a file is refetched only when its
// `modifiedTime` moves, and "Business Case" has not been edited since 2026-09-16,
// so the tab nobody could find would have stayed missing until somebody typed in it.
// v5: v4 titled every document neutrally. Two classes are now marked ON THE TITLE —
// copy we wrote in a customer's voice, and the example figures in a KPI definition
// table — and the mark is what stops the brain quoting either as measured fact. Same
// trap as v4: the mark is applied at WRITE time, so without this bump it reaches only
// documents somebody happens to edit — or knew to delete by hand, which covers the
// three documents we found and none we did not.
//
// A CORRECTION, kept because the wrong version shipped in this comment first. It said
// deleting a document's chunks does not force a refetch, citing three deleted
// documents still absent "a full cycle later". The cycle it cited started at 08:52:25
// and the deletion ran at 09:02:31 — the run was ten minutes older than the thing it
// was supposed to show. Two of the three were back and marked by 13:52. Deleting DOES
// force a refetch (absent means unknown, unknown means fetch); what it cannot do is
// reach the documents nobody thought to delete. Check a run's start time against the
// action before reading its counters as evidence.
// v6: v5 cut a spreadsheet at 400,000 characters in all, so a workbook's later tabs were never
// indexed, and did not record a document's part count on its first part, so a document left
// with parts missing was never read again (2026-10-16). Bumped so every document is rebuilt
// once with both; a rewrite of unchanged text keeps its embedding.
export const DRIVE_BUILDER_VERSION = 6;

const DOC_MIME = "application/vnd.google-apps.document";
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";

/**
 * Cap on the text taken from ONE pdf, ~167 chunks at BODY_LIMIT.
 *
 * Not theoretical: a single Drive file ("Pitchbook Investors Data") is already
 * 3,242 chunks -- 13% of the whole corpus, and 13% of the embedding budget, from
 * one data export. Nothing stopped it, because no source caps a single document.
 * A 300-page contract fits comfortably under this; a data dump does not.
 *
 * Caps the NEW source only. The oversized documents that predate it needed a
 * person's decision rather than a rule, and got one on 2026-09-06 --
 * see SKIP_FILE_IDS below.
 */
const PDF_TEXT_LIMIT = 400_000;

/**
 * Documents this ingester indexes nothing from.
 *
 * AN EXPLICIT ID LIST, NOT A RULE, and that is the whole point. The obvious rule
 * -- "drop the big PDFs" -- destroys the fourteen `LoveIQ_*_Preview.pdf` files,
 * which are 58-60 parts each of our OWN product and the only thing in the corpus
 * that can answer what a given archetype's report actually says. It would also
 * take the PhD thesis and the research papers, which are the sourcing behind
 * user-facing claims. No size, extension or folder test separates those from a
 * trade paperback; only a human reading the titles does.
 *
 * What is here: one investor data export at 3,242 chunks (10.5% of the entire
 * corpus, from a spreadsheet), and fourteen third-party books at ~170 parts each.
 * Together roughly 18% of everything indexed, none of it anything LoveIQ knows
 * about itself -- and measured, they surface as top hits on questions they cannot
 * answer, because a 2,400-character book page matches almost any vocabulary.
 *
 * Kept deliberately: the academic sources. Decision recorded 2026-09-06.
 *
 * The walk still skips all fourteen books. Eleven of them, the ones on love, desire and
 * sex, are searchable since 2026-09-28 as source `book`, loaded whole by
 * scripts/brain-books.ts and OPT-IN in brain_search, so they cannot crowd out company
 * answers the way they did here. The other three (leadership, habits, persuasion) are
 * not relevant to what LoveIQ measures and stay out.
 */
/* eslint-disable no-secrets/no-secrets -- Google Drive FILE IDS, not credentials.
   They appear in every Drive URL, and each is already stored in this corpus as
   `brain_chunk.source_id` and inside each chunk's public `url`. Scoped rather
   than file-level so a real secret added below this block is still caught. */
const SKIP_FILE_IDS = new Set([
  "1CK4rTwWyL9NPDrGNTTzy2-ElZGBuZ9PFh4eWa58b-2M", // Pitchbook Investors Data (3,242)
  "1IM31OqVpLOl9Rs7Z3ndixKWeYqHX2xkp", // The 15 Commitments of Conscious Leadership.pdf
  "1l98gvhLBXhbFf5wq3plctq7V9n-2Jx9z", // Come As You Are.pdf
  "1RwRoB-igQqsvzE6LHno97G8WwqynTy6S", // The 7 Habits of Highly Effective People.pdf
  "1hnM-VS1B3BAe3LHFRviEsAPRMdi3j_2z", // The Psychology of Human Sexuality.pdf
  "1qYkpYT1qCsDVK9RLM6vFh-hYctVWa02E", // Magnificent Sex.pdf
  "1NhDPQYzkYIqpJU3ltCnM_rK0sq3xyjSl", // Erotism.pdf
  "1WDJ-weS-2WKa_I2oqhjGrMDpJ7jvT9mU", // Womens Anatomy of Arousal.pdf
  "1gR4xfkr6TyPRaz0Io2m-Wf7BwufnEnx-", // Methods of Persuasion.pdf
  "1rz74juprM1AaD6uYQGtFaATisFeiLLRA", // Why We Love.pdf
  "13DIy7VHqC9kRej_u2Cz2esDS8AmdGD79", // Mating in Captivity.pdf
  "1FoZvl6x7jp5Wlcik9XKfYJeXvX_Ifixt", // The Ethical Slut.pdf
  "1bfIb9WMlptdXDXnmp551QycCI7hYlg8x", // The Hite Report.pdf
  "1VE2ia5QOxvnXXrvP4qxWyKU1bigkFdgu", // Sex at Dawn.pdf
  "1aSbmxqaOOmgX82AAanW-yQfC6kTBdnPp", // Bonk.pdf

  //
  // A SIBLING PRODUCT'S ENGINEERING DOCS, 20 files and 121 chunks. Same decision as
  // its issue-tracker mail (GMAIL_EXCLUDE_SUBJECTS) and for the same measured reason,
  // taken one step later: with that mail gone, THESE took rank 1 on three of twenty
  // ordinary LoveIQ questions -- "what is the status of the backend work", "what
  // analytics and tracking do we have", "what is the plan for sign in and accounts".
  // Per chunk they were worse than the 1,308 mails, because a long-form title
  // ("Backend Foundation Report", "Analytics Summary") matches generic engineering
  // wording and the title carries double weight in the ranker.
  //
  // Ids rather than a title or folder rule: four of the twenty carry no trace of the
  // project in their filename and would survive any name test, and no size or folder
  // test separates them from our own docs. Deliberately UNLABELLED here -- the file
  // ids are already public in every chunk's url, but the project's name is not, and
  // this repository is public. Verified before removal: none of the twenty contains
  // LoveIQ content. Thirteen chunks match the string "LoveIQ" and all thirteen are
  // the Atlassian hostname in a ticket url, not our product.
  //
  "1AxlHrIVgycXHlVWOtc-YMaUFJzb7jzYh", // sibling project, 2 chunks
  "1m4bdzMVjzoEcnZW36OH2sPzSMmIYHMnB", // sibling project, 2 chunks
  "1rZyQIk2tk11bHOyXz_653cBkNwQNY70f", // sibling project, 4 chunks
  "1bMAv-8gS1dFFzhLi1QcNn5dlWs5Wybf7", // sibling project, 5 chunks
  "1ErNBksqyb0rnKq6uWuUfxPUZnInIZwkC", // sibling project, 4 chunks
  "1_BPPebFUwiKZK7YN1r3oeJDE4fcAO0nu", // sibling project, 6 chunks
  "1SKbX_eJkgMy-1ZdmxVt7vq6fRX2sGYDe", // sibling project, 3 chunks
  "1Mk2utAPMa0_o20UJjWVMJw9Ep104OG5m", // sibling project, 4 chunks
  "1jy5P4HfVfUqlqixnaDd-TurpHQWcZvKn", // sibling project, 5 chunks
  "1bgXowHv0oQKY4lBvl1bvA_6Zbkh9UNNX", // sibling project, 3 chunks
  "1ZM0APARBf5dmgv15dQ47FXjxOUOqHgUq", // sibling project, 9 chunks
  "1-VodwT9lGUF3CkQd_0E8VqHE-ufylDdL", // sibling project, 4 chunks
  "1TYrhNkRorQxVOWR4O6_uu7Ka6BrZJdmv", // sibling project, 24 chunks
  "1SrWmoox8w9o5Y6vZcUFmheeTrgGQ8CiK", // sibling project, 5 chunks
  "1118DEybDx5mDZBST0l1zrAaqlCTX3Lyy", // sibling project, 10 chunks
  "1CdI8DqPBblaWO-yyF7kxh26Lea0NKSSR", // sibling project, 6 chunks
  "1i3Zo0MNbZ8OKRZQg83i0emuQjDumPx3Y", // sibling project, 6 chunks
  "1XVHkrtsCPQTQap0rujC7n02PElqqqE5s", // sibling project, 5 chunks
  "1aBr687qwORqJrHmju18eNLAwo-R6tl6Y", // sibling project, 7 chunks
  "1wTYYD4it-lnlVJ0pUOMWvOu6hNHe7wh5", // sibling project, 5 chunks

  //
  // THE MIRA LIBRARY'S BOOKS FOLDER, 15 files (about 2,500 parts), indexed 12-13 Nov 2026.
  // Sanjin's library README asks to keep this folder out of every tool: they are
  // shadow-library copies, held only until bought copies replace them (the folder is
  // named "books (replace with bought copies)"). Ids, as above; the sweep removes what was
  // already indexed.
  //
  "1cucCLZCAUX97Wcq8J907H8C0QiaszvS1", // K11_Thompson-1999_Exacting-Beauty.pdf
  "1qz96N-jAkmR_19eyNhI1ZHi0ST9Qc7Ds", // K13_Gilbert-2010_Compassion-Focused-Therapy.pdf
  "1Gd51GCdXFwQ8KOEgUHZuozLw7hxUy23d", // K14_Hall-Binik-2014_Principles-Sex-Therapy-5th-ed.pdf
  "1J3AI0fdIzPWGiLfltwKooOmwfw-yOmLw", // K15_Sandoz-DuFrene-2013_Living-with-Your-Body.pdf
  "1mAmFFVu7crQGhjcK3rYJecTGGqk3kT0B", // K16_Pearson-2010_ACT-for-Body-Image.pdf
  "12v4CkBH91w0o5fes25vJgj37a0H1O1Q4", // K17_Germer-Neff-2019_Teaching-MSC.pdf
  "1_WHgD03nVHJXkZ3xLfzE5PtIaW3xmv87", // K07_Tylka-Piran-2019_Handbook-Positive-Body-Image.pdf
  "1O0jBJU_4V6qShsk1Uyyuf0PbvXAr7Tzz", // K05_Heiman-LoPiccolo_Becoming-Orgasmic.pdf
  "1YCZeR5BlgOwqIm-mX1hLKNW6grFvS3Hi", // K10_Cash-Smolak-2011.pdf
  "11NfEI0gyqzHdjZbLol5qmYSVVaHJNbYl", // K09_Neff-Germer-2018.pdf
  "1QiqRvuhXerNgr0N2XH5BCFuYCD7MULye", // C27_Neff-2011.pdf
  "1Do3INehNbQSMuIB7ZMtKbS9Y4PSTXrgn", // C26_Cash-2008.pdf
  "1EQMdi9hBBoKS0KoA7HhDRNIdR1fyTdxk", // C25_Weiner-2017.pdf
  "1tCIZPmj6a0NcmJeoYEey1s7Xtye4YoGe", // C24_Brotto-2018.pdf
  "1KpeqFkAzRsESlensfYI5nBJ5D2rKyHPm", // C24_Brotto-Workbook.pdf
]);
/* eslint-enable no-secrets/no-secrets */

/**
 * Google's own divider between Gemini's written notes and the raw transcript.
 * Verified present in 114 of 114 meeting notes in the corpus. Google's string,
 * not ours, so if they change it this fails loudly (section unset + a warning)
 * rather than mislabelling half of every note.
 */
const TRANSCRIPT_DIVIDER = /You should review Gemini's notes to make sure they'?re accurate/i;

/**
 * The two halves of a Gemini meeting note.
 *
 * Exported because the `search_company_context` tool description tells callers to
 * filter on these EXACT strings — `{"section": "summary"}` is how you ask for what
 * was decided rather than what was said. A rename here would leave that description
 * pointing at a value nothing emits, which is a tool that lies rather than one that
 * errors, so a test couples the two.
 */
export const DRIVE_SECTIONS = ["summary", "transcript"] as const;
export type DriveSection = (typeof DRIVE_SECTIONS)[number];

/** Below this, a pdf is a scan with no text layer, and indexing it yields a
 *  title-shaped chunk with no content. We have no OCR, so it is skipped. */
const PDF_MIN_CHARS = 200;

/**
 * EVERY FILE ON THE COMPANY DRIVE WE CAN TURN INTO TEXT, not just meeting notes.
 *
 * This used to fetch Google Docs alone, which was 24 call notes. The Drive that
 * ec@loveiq.org can see actually holds 980 items: 284 Docs, 213 PDFs, 141 folders,
 * 98 markdown files, 43 Word documents, 39 Sheets and 20 CSVs. Everything except
 * the meeting notes was invisible to the brain.
 *
 * Three ways to get text out, by type:
 *  - Google Docs and Sheets EXPORT (Docs to text, Sheets to CSV).
 *  - Plain-text formats DOWNLOAD as-is (`alt=media`).
 *  - `.docx` downloads and goes through `mammoth`, which is already a dependency.
 *
 *  - PDFs DOWNLOAD and go through `unpdf`. Drive refuses to export them ("Export
 *    only supports Docs Editors files", HTTP 403), so the bytes are fetched and
 *    the text layer read locally. A scan with no text layer is skipped rather
 *    than indexed as an empty husk -- there is no OCR here.
 */
const PLAIN_MIMES = new Set([
  "text/markdown",
  "text/plain",
  "text/csv",
  "application/json",
  "text/html",
]);

/**
 * CODE FILES AND ZIPS: how the team hands over code. A zip is read for the text files inside
 * (`zipText`). The Libido Blueprint's "Engine · Final" (the reference engine, its test profiles
 * and every expected report) sat in the shared final folder next to four indexed documents, and
 * nothing in it could be found (17 Dec 2026). On stricter terms than documents, see
 * `isUnwantedPackage`.
 */
const CODE_MIMES = new Set(["text/x-python", "text/javascript", "application/javascript"]);
const ZIP_MIMES = new Set(["application/zip", "application/x-zip-compressed"]);

/** Everything the listing asks for, as a Drive `q` fragment. */
const WANTED_MIMES = [
  DOC_MIME,
  SHEET_MIME,
  DOCX_MIME,
  PDF_MIME,
  ...PLAIN_MIMES,
  ...CODE_MIMES,
  ...ZIP_MIMES,
];

/**
 * Google Meet does not always put the note IN the meeting folder — for meetings
 * organised by someone else it drops a SHORTCUT pointing at a document in their
 * Drive. Measured in the LoveIQ `Google Meet` folder: one series holds 23 real
 * documents, and three others hold nothing but shortcuts, one of which points at a
 * video. So a query for documents alone finds 23 of 24 available notes.
 */
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

/** What every way in asks Drive about a file: the listing, a colleague's Drive, a shortcut's target. */
const FILE_FIELDS =
  "id,name,mimeType,size,modifiedTime,createdTime,webViewLink,owners(emailAddress),properties";

interface DriveFile {
  id?: string;
  name?: string;
  mimeType?: string;
  /** Bytes, as Drive writes them: a string. */
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  webViewLink?: string;
  owners?: Array<{ emailAddress?: string }>;
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
  properties?: Record<string, string>;
}

/**
 * Statuses Drive returns transiently under completely normal operation. Google documents
 * the remedy as retry-with-backoff; the API is explicitly not expected to be 100%.
 */
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [400, 1200];

/**
 * One Drive request, retried on a transient refusal.
 *
 * WHY THIS MATTERS MORE THAN IT LOOKS. The listing walk gave up permanently on the first
 * non-ok response, so a single 500 on page 4 of 8 ended the whole walk — and because the
 * sweep only runs after a COMPLETE walk, no deleted document was ever removed from the
 * corpus. On 2026-09-13 that was the live state: `stopped=listing-refused@p4:500`, with
 * nothing in the alert reading as a failure. Retrying here rather than in the listing
 * loop fixes the export path too, which was failing the same way (`stopped=export-failed`).
 *
 * A 4xx that is not 429 is the caller's fault and is returned immediately: retrying a
 * 403 just spends the time budget arriving at the same answer.
 *
 * A TIMEOUT IS A 504 HERE. `fetchWithTimeout` throws instead of answering, which skipped
 * this retry and every caller's refusal handling, so one slow request ended the whole run:
 * three runs on 2026-09-28, two of them on one colleague's first listing page, which
 * took 13.8s, 0.6s and 4.8s on three tries that evening against ~0.5s for everyone else.
 * Retried like the gateway timeout it amounts to, and handed back as one, so it costs
 * what a slow 504 already could and the callers' own handling decides what it means.
 */
async function driveGet(token: string, path: string): Promise<Response> {
  let res: Response | undefined;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS[attempt - 1] ?? 1200));
      logger.info({ attempt, status: res?.status }, "brain-ingest drive: retrying");
    }
    // An absolute URL passes through, so the Sheets API reuses this retry/backoff
    // instead of growing a second copy of it.
    try {
      res = await fetchWithTimeout(path.startsWith("https://") ? path : `${API}${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        timeoutMs: TIMEOUT_MS,
      });
    } catch (err) {
      logger.warn({ attempt, err: String(err) }, "brain-ingest drive: request failed");
      res = new Response(String(err), { status: 504 });
    }
    if (!RETRYABLE.has(res.status)) return res;
  }
  // Out of attempts: hand back the last refusal so the caller names it as it always did.
  return res as Response;
}

/** Every Google Doc the service account can see. */
async function listDocs(
  token: string,
  isOutOfTime: () => boolean
): Promise<{ items: DriveFile[]; complete: boolean; stopped?: string }> {
  const out: DriveFile[] = [];
  let complete = true;
  /**
   * WHICH of the ways to stop actually happened, first one wins.
   *
   * `complete=false` alone is not a diagnosis. Measured 2026-09-07, brain-drive had
   * reported it on 21 of 21 runs with no way to tell a listing cap from a refused
   * page from the clock — and the three want completely different fixes. Gmail
   * already learned this and named its exits; this is the same idea.
   */
  let stopped: string | undefined;
  const stop = (why: string) => {
    complete = false;
    stopped ??= why;
  };
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    if (isOutOfTime()) {
      stop(`time-budget@listing:p${page}`);
      break;
    }
    // Shortcuts come back in the same query so a second pass is not needed.
    const q = encodeURIComponent(
      `(${[...WANTED_MIMES, SHORTCUT_MIME].map((m) => `mimeType='${m}'`).join(" or ")}) ` +
        `and trashed=false`
    );
    const fields = encodeURIComponent(
      `nextPageToken,files(${FILE_FIELDS},shortcutDetails(targetId,targetMimeType))`
    );
    const res = await driveGet(
      token,
      `/files?q=${q}&fields=${fields}&pageSize=${PAGE_SIZE}` +
        `&includeItemsFromAllDrives=true&supportsAllDrives=true` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "")
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      logger.warn({ status: res.status, detail }, "brain-ingest drive: list failed");
      return { items: out, complete: false, stopped: `listing-refused@p${page}:${res.status}` };
    }
    const json = (await res.json().catch(() => null)) as {
      files?: DriveFile[];
      nextPageToken?: string;
    } | null;
    // NOT an empty last page. The timeout also covers reading the body, and a page that
    // could not be read has no nextPageToken, so it called a cut-short listing complete
    // and handed the sweep everything after it.
    if (!json) return { items: out, complete: false, stopped: `listing-unreadable@p${page}` };
    for (const f of json.files ?? []) if (f.id) out.push(f);
    pageToken = json.nextPageToken;
    if (!pageToken) break;
    // The cap is PAGE_SIZE * MAX_PAGES documents. Named separately because hitting it
    // is a capacity decision to revisit, not a fault to chase.
    if (page === MAX_PAGES - 1) stop(`page-cap@${MAX_PAGES}x${PAGE_SIZE}`);
  }
  return { items: out, complete, stopped };
}

/**
 * Everything in a COLLEAGUE'S Drive, not just the admin's.
 *
 * THE GAP THIS CLOSES, measured 2026-09-19. This walk reads as one account, so it
 * sees only what that account owns or has been shared. Impersonating each colleague
 * in turn and diffing showed 124 documents invisible to it, 97 of them one person's.
 * `resolveShortcuts` below names one cause: Meet files a meeting note in the
 * ORGANISER's Drive, so every meeting we did not organise was unreadable.
 *
 * WIDENED FROM MEETING NOTES TO EVERYTHING, on an explicit decision recorded
 * 2026-09-21. The narrow version indexed only files matching `notes by gemini`,
 * because reading a colleague's whole Drive also reaches documents that are theirs
 * rather than the company's. That trade was put to the owner and the answer was to
 * index everything, so the rule is now the same one the admin walk uses: the file
 * types below, not trashed, minus the exclusions every listed file passes through in
 * `ingestDrive`: `SKIP_FILE_IDS`, `isVendorBilling`, `isJobApplication` and
 * `isLegalInstrument` by name, and `isPrivateLegalMatter` by content once read.
 *
 * WHAT THAT MEANS IN PRACTICE, as of 2026-09-23. When this widened, the reachable set
 * included a shareholders agreement, employee option terms, a confidential information
 * memorandum and a colleague's landlord dispute. The agreement and the option terms are
 * now refused by `isLegalInstrument` (2026-09-22), the tenancy matter by
 * `isPrivateLegalMatter` (2026-09-22/23). The memorandum is still in by the decision
 * above; `SKIP_FILE_IDS` is the mechanism if that is reconsidered, which is why it is
 * an explicit id list rather than a rule.
 *
 * CVs stay out regardless — `isJobApplication` is applied to this listing too, and a
 * test drives a colleague's CV through the whole walk to prove it.
 *
 * A refusal for one colleague is not an error for the walk. Their files stay
 * unreadable exactly as they were before this existed.
 */
export async function colleagueDocuments(
  alreadyListed: ReadonlySet<string>,
  isOutOfTime: () => boolean,
  oidcToken?: string | null
): Promise<{
  items: DriveFile[];
  /**
   * The token each note must be READ with, by file id.
   *
   * The admin token that lists the rest of Drive cannot fetch these — that is the
   * whole reason they were invisible. Listing them with a colleague's token and then
   * exporting them with the admin's produced a 404 for every one, and fourteen of
   * those tripped the export-failure tolerance, which stopped the walk early AND
   * blocked the sweep, because the sweep gate is the listing being complete.
   */
  tokens: Map<string, string>;
  asked: number;
  refused: number;
  /**
   * Whether every mailbox was walked to the end.
   *
   * THIS IS A SWEEP GATE, not a statistic. `listed.complete` decides whether the sweep
   * deletes rows that were not listed this run, and it used to read `raw.complete` —
   * the ADMIN listing alone. That was survivable while this function returned at most
   * fourteen meeting notes; once it returns a colleague's whole Drive, a run that
   * stopped early or lost one mailbox to a refused token would make up to a hundred
   * previously-indexed documents look deleted. Too few to trip the majority guard, so
   * they would go, come back on the next run, and go again.
   *
   * A refusal counts as incomplete for the same reason: a colleague reachable
   * yesterday and refused today has not lost their documents, and the sweep must not
   * act as though they had.
   */
  complete: boolean;
}> {
  const mailboxes = await domainMailboxes(oidcToken);
  /**
   * `null` and `[]` are different answers and only one of them is a failure.
   *
   * `null` means the directory could not be READ, so we do not know whose files we
   * are missing — not complete, and the sweep must not run on it. An empty ARRAY
   * means it was read and there is nobody to walk, which is a complete answer and is
   * also the normal state anywhere the directory is not configured. Conflating them
   * blocks the sweep forever in exactly those environments.
   */
  if (!mailboxes) return { items: [], tokens: new Map(), asked: 0, refused: 0, complete: false };
  if (mailboxes.length === 0)
    return { items: [], tokens: new Map(), asked: 0, refused: 0, complete: true };

  const items: DriveFile[] = [];
  const tokens = new Map<string, string>();
  const seen = new Set(alreadyListed);
  let asked = 0;
  let refused = 0;
  let complete = true;

  for (const mailbox of mailboxes) {
    if (isOutOfTime()) {
      complete = false;
      break;
    }
    const userToken = await getDelegatedToken(mailbox, DRIVE_SCOPE, Date.now(), oidcToken);
    if (!userToken) {
      refused += 1;
      complete = false;
      continue;
    }
    asked += 1;
    /**
     * The same file types the admin walk asks for, so a document is indexed on the
     * same terms whoever happens to own it — including `SHORTCUT_MIME`, which
     * `resolveShortcuts` needs to follow a Meet note filed in someone else's Drive.
     */
    const q = encodeURIComponent(
      `'${mailbox.replace(/'/g, "\\'")}' in owners and trashed=false and ` +
        `(${[...WANTED_MIMES, SHORTCUT_MIME].map((m) => `mimeType='${m}'`).join(" or ")})`
    );
    const fields = encodeURIComponent(
      `nextPageToken,files(${FILE_FIELDS},shortcutDetails(targetId,targetMimeType))`
    );
    /**
     * PAGED, which the meeting-note version did not need to be. One colleague owns
     * 197 documents on their own, and a single unpaged `pageSize=200` would have
     * silently returned the first page and called the walk complete — the quiet
     * truncation this file has been bitten by before.
     */
    let pageToken = "";
    for (let page = 0; page < MAX_PAGES; page++) {
      if (isOutOfTime()) {
        complete = false;
        break;
      }
      const res = await driveGet(
        userToken,
        `/files?q=${q}&fields=${fields}&pageSize=${PAGE_SIZE}` +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "")
      );
      if (!res.ok) {
        refused += 1;
        complete = false;
        break;
      }
      const body = (await res.json().catch(() => null)) as {
        files?: DriveFile[];
        nextPageToken?: string;
      } | null;
      // Unreadable is not "no more files" (see listDocs).
      if (!body) {
        refused += 1;
        complete = false;
        break;
      }
      for (const f of body.files ?? []) {
        if (!f.id || seen.has(f.id)) continue;
        seen.add(f.id);
        tokens.set(f.id, userToken);
        items.push(f);
      }
      pageToken = body.nextPageToken ?? "";
      if (!pageToken) break;
      // Ran out of pages before running out of files.
      if (page === MAX_PAGES - 1) complete = false;
    }
  }
  return { items, tokens, asked, refused, complete };
}

/**
 * Turn the raw listing into the documents we can actually read.
 *
 * A shortcut is a pointer, not a file: its own `modifiedTime` tracks the pointer,
 * so the TARGET's metadata has to be fetched or the incremental check would never
 * notice the note being edited. One extra request per shortcut, and shortcuts are
 * a handful.
 *
 * An unreadable target is NOT an error. Google Meet creates a shortcut whenever
 * the meeting was organised by somebody else, and the note then lives in THEIR
 * Drive — so "we cannot read it" is the normal state until that person shares
 * their own folder. It is counted and logged rather than warned about, because it
 * is information for a human, not a fault to page anyone over.
 *
 * Video targets are skipped outright: a recording is not text and there is no OCR
 * or transcription step here, so indexing an empty body would be worse than
 * skipping it.
 */
async function resolveShortcuts(
  token: string,
  listed: DriveFile[],
  isOutOfTime: () => boolean
): Promise<{ docs: DriveFile[]; unreachable: number; skippedNonDoc: number; failed: number }> {
  const docs: DriveFile[] = [];
  const seen = new Set<string>();
  let unreachable = 0;
  let skippedNonDoc = 0;
  /**
   * Lookups that got no answer about the note: anything but a 404 (a timeout, an
   * overload, Drive's 403 rate limit, a 401 from a token that expired mid-run), an
   * unreadable body, or no time left to ask. Unlike an unshared target, the note may well
   * exist, and leaving it out of a complete listing let the sweep delete it, so any of
   * these makes the listing incomplete. About 130 shortcuts across the colleagues' Drives
   * on 2026-09-28, so the clock is checked here too.
   */
  let failed = 0;

  for (const f of listed) {
    if (f.mimeType && WANTED_MIMES.includes(f.mimeType) && f.id) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      docs.push(f);
    }
  }

  for (const f of listed) {
    if (f.mimeType !== SHORTCUT_MIME) continue;
    const targetId = f.shortcutDetails?.targetId;
    if (!targetId) continue;
    if (!WANTED_MIMES.includes(f.shortcutDetails?.targetMimeType ?? "")) {
      skippedNonDoc += 1;
      continue;
    }
    // A target can also be directly visible; do not index it twice.
    if (seen.has(targetId)) continue;

    if (isOutOfTime()) {
      failed += 1;
      continue;
    }
    const res = await driveGet(
      token,
      `/files/${encodeURIComponent(targetId)}` + `?fields=${FILE_FIELDS}&supportsAllDrives=true`
    );
    if (!res.ok) {
      // Drive answers 404 for a file this account cannot see: the unshared note above.
      if (res.status === 404) unreachable += 1;
      else failed += 1;
      continue;
    }
    const target = (await res.json().catch(() => null)) as DriveFile | null;
    if (!target) {
      failed += 1;
      continue;
    }
    if (!target.id) {
      unreachable += 1;
      continue;
    }
    seen.add(target.id);
    // Keep the SHORTCUT's name: it is the one that carries the meeting title in
    // the folder the team actually looks at.
    docs.push({ ...target, name: target.name || f.name });
  }

  return { docs, unreachable, skippedNonDoc, failed };
}

/** A Google Doc as plain text. */
/** Strip the BOM and CRLFs Google exports carry; both show up inside chunk bodies. */
const clean = (t: string): string =>
  t
    .replace(/^\ufeff/, "")
    .replace(/\r\n/g, "\n")
    .trim();

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";

/**
 * 800,000 characters a spreadsheet, SHARED FAIRLY BETWEEN ITS TABS.
 *
 * The whole file used to be cut at 400,000, so every tab after the first big one was never
 * indexed. The "Assessments" workbook holds 3.2 million characters in 22 tabs, 2.3 million of
 * them in Challenges, and only its first 5 tabs were in the corpus when the team searched for
 * its Emotions, Areas of life and Life Situations tabs on 2026-10-16. Now a tab smaller than
 * its fair share goes in whole, what it leaves is shared among the larger ones, and a cut is
 * said where it is made, so every tab is there.
 */
const SHEET_TEXT_LIMIT = 800_000;

const TAB_CUT =
  "[truncated: this tab is longer than the brain indexes; open the sheet for the rest]";

/** The tabs' texts joined, each cut to its fair share of `budget`. Exported for tests. */
export function fitTabs(
  tabs: string[],
  budget: number = SHEET_TEXT_LIMIT,
  cutNote: string = TAB_CUT
): string {
  const allow = new Array<number>(tabs.length).fill(0);
  let left = budget;
  // Smallest first: a tab under the even share frees the rest for the bigger ones.
  const bySize = tabs.map((t, i) => [t.length, i] as const).sort((a, b) => a[0] - b[0]);
  bySize.forEach(([size, i], k) => {
    const share = Math.floor(left / (tabs.length - k));
    allow[i] = Math.min(size, share);
    left -= allow[i]!;
  });
  return tabs
    .map((tab, i) => {
      if (tab.length <= allow[i]!) return tab;
      // On a line, so a row is never half shown; the heading always stays.
      const head = tab.indexOf("\n") + 1 || tab.length;
      const at = tab.lastIndexOf("\n", allow[i]);
      return `${tab.slice(0, Math.max(at, head))}\n${cutNote}`;
    })
    .join("\n\n");
}

/**
 * EVERY TAB, not just the first one.
 *
 * `files.export?mimeType=text/csv` is what this used to do, and CSV is a
 * single-table format — Drive answers with the FIRST worksheet and silently drops
 * the rest. Found 2026-09-19: "Business Case" has two tabs, `Costs` and `Core_KPI`,
 * and the brain held only the cost lines. Asked about the KPI table it said it could
 * not see the file, which is worse than saying nothing: the file WAS indexed, so
 * every check that counts documents called it present.
 *
 * The Sheets API takes `drive.readonly`, which this token already carries, so no new
 * scope and no admin grant. Two calls: the tab names, then every tab's values in one
 * `batchGet`.
 */
export async function sheetTabTitles(token: string, fileId: string): Promise<string[]> {
  const metaRes = await driveGet(
    token,
    `${SHEETS_API}/${fileId}?fields=${encodeURIComponent("sheets(properties(title))")}`
  );
  if (!metaRes.ok) throw new Error(`sheets-meta ${metaRes.status}`);
  const meta = (await metaRes.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
  return (meta.sheets ?? [])
    .map((sh) => sh?.properties?.title)
    .filter((t): t is string => typeof t === "string" && t.length > 0);
}

/**
 * The tabs that actually PRODUCE a heading — i.e. the ones with at least one
 * non-empty row.
 *
 * `sheetText` skips an empty tab outright (`if (rows.length === 0) return`), so a
 * reconciliation that expects one heading per TITLE reports a false gap for every
 * empty tab. Measured 2026-09-20: a tab literally named ">>> Archive", used as a
 * visual separator and holding nothing, was reported as a missing tab.
 *
 * This exists so the check can replicate the ingester's rule instead of a
 * simplification of it.
 */
export async function sheetTabsWithRows(token: string, fileId: string): Promise<string[]> {
  const titles = await sheetTabTitles(token, fileId);
  if (titles.length === 0) return [];
  const ranges = titles
    .map((t) => `ranges=${encodeURIComponent(`'${t.replace(/'/g, "''")}'`)}`)
    .join("&");
  const res = await driveGet(
    token,
    `${SHEETS_API}/${fileId}/values:batchGet?${ranges}&majorDimension=ROWS`
  );
  if (!res.ok) throw new Error(`sheets-values ${res.status}`);
  const payload = (await res.json()) as { valueRanges?: Array<{ values?: unknown[][] }> };
  return titles.filter((_, i) => {
    const rows = (payload.valueRanges ?? [])[i]?.values ?? [];
    return rows.some((row) => row.join("").trim().length > 0);
  });
}

/**
 * One cell as `sheetText` writes it: on one line. A line break inside a cell would let it
 * forge the "## <tab>" heading `markedParts` splits a spreadsheet at (cutting an example
 * tab's later rows away from its mark), and let `fitTabs`, which cuts at line ends, cut a
 * row in the middle.
 */
export function sheetCell(cell: unknown): string {
  return String(cell ?? "")
    .trim()
    .replace(/\s*\n\s*/g, " ");
}

async function sheetText(token: string, fileId: string): Promise<string> {
  const titles = await sheetTabTitles(token, fileId);
  if (titles.length === 0) return "";

  // A1 notation: the whole tab is just its quoted name, and an apostrophe in that
  // name is escaped by doubling. Get them all in one request rather than one each.
  const ranges = titles
    .map((t) => `ranges=${encodeURIComponent(`'${t.replace(/'/g, "''")}'`)}`)
    .join("&");
  const valRes = await driveGet(
    token,
    `${SHEETS_API}/${fileId}/values:batchGet?${ranges}&majorDimension=ROWS`
  );
  if (!valRes.ok) throw new Error(`sheets-values ${valRes.status}`);
  const payload = (await valRes.json()) as { valueRanges?: Array<{ values?: unknown[][] }> };

  const parts: string[] = [];
  (payload.valueRanges ?? []).forEach((vr, i) => {
    const rows = (vr.values ?? [])
      .map((row) => row.map(sheetCell).join(", ").trim())
      .filter((line) => line.replace(/,/g, "").trim().length > 0);
    if (rows.length === 0) return;
    // NAME THE TAB. Without it two tables run together and a reader cannot tell which
    // sheet a number came from — the same reason chunks carry their document title.
    parts.push(`## ${titles[i] ?? `Sheet ${i + 1}`}\n${rows.join("\n")}`);
  });

  return clean(fitTabs(parts));
}

async function docText(
  token: string,
  fileId: string,
  mimeType?: string,
  isOutOfTime?: () => boolean
): Promise<string> {
  // Google-native files must be EXPORTED; everything else downloads with alt=media.
  // Asking for the wrong one is a 403 that reads like a permission problem.
  if (mimeType === SHEET_MIME) {
    try {
      return await sheetText(token, fileId);
    } catch (err) {
      // Fall back to the old first-tab-only export rather than losing the file
      // entirely — but say so, because a silent fallback is how this went unnoticed.
      logger.warn({ err, file: fileId }, "brain-ingest drive: sheets api failed, first tab only");
      const res = await driveGet(token, `/files/${fileId}/export?mimeType=text%2Fcsv`);
      if (!res.ok) throw new Error(`export ${res.status}`);
      return clean(await res.text());
    }
  }

  if (mimeType === DOC_MIME) {
    const res = await driveGet(token, `/files/${fileId}/export?mimeType=text%2Fplain`);
    if (!res.ok) throw new Error(`export ${res.status}`);
    return clean(await res.text());
  }

  const res = await driveGet(token, `/files/${fileId}?alt=media`);
  if (!res.ok) throw new Error(`download ${res.status}`);

  if (mimeType === PDF_MIME) {
    const buf = new Uint8Array(await res.arrayBuffer());
    /**
     * A ZERO-BYTE PDF IS NOT AN EXPORT FAILURE.
     *
     * pdfjs throws `The PDF file is empty, i.e. its size is zero bytes` for one, which
     * lands in the catch and is reported as a failed export — for ever, because nothing
     * about the file will change. Measured 2026-09-18: two such files had been failing
     * on every hourly run since at least 2026-09-08, and one of them used to abort the
     * whole walk. A file with no bytes is the case `!text.trim()` already handles, and
     * belongs in `empty=` with the other duds rather than in the failure list, which
     * should only ever hold things somebody can act on.
     */
    if (buf.byteLength === 0) return "";
    const { extractText, getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(buf);
    const { text } = await extractText(doc, { mergePages: true });
    const joined = clean(Array.isArray(text) ? text.join("\n") : text);
    if (joined.length < PDF_MIN_CHARS) return "";
    return joined.length > PDF_TEXT_LIMIT
      ? `${joined.slice(0, PDF_TEXT_LIMIT)}\n\n[truncated: this pdf is longer than the brain indexes]`
      : joined;
  }

  if (mimeType === DOCX_MIME) {
    // `mammoth` is already a dependency; it turns .docx into plain text without
    // pulling in an office suite.
    const mammoth = await import("mammoth");
    const buf = Buffer.from(await res.arrayBuffer());
    const out = await mammoth.extractRawText({ buffer: buf });
    return clean(out.value);
  }

  if (mimeType && ZIP_MIMES.has(mimeType))
    return zipText(new Uint8Array(await res.arrayBuffer()), isOutOfTime);
  const text = clean(await res.text());
  return mimeType && CODE_MIMES.has(mimeType) ? withoutSecrets(text, fileId) : text;
}

/** A secret's name: `DB_PASSWORD`, `"token"`, `cfg["secret"]`, or the one a `value` belongs to. */
const SECRET_NAME =
  // eslint-disable-next-line security/detect-unsafe-regex -- linear: 0.6 s at most on 2 MB
  /(?:pass(?:wor[dt]|wd|phrase)\w{0,20}|pwd|secret|token|authorization|(?:api|access|secret|private)[_-]?key)["'`*\]]*(?:[,\s]*["']?value["']?)?/
    .source;
const SIGN = /\s*[!:=]={0,2}/.source;
/**
 * In settings, notes and comments the secret is all that follows, on this line or the next, and the
 * whole of a YAML block (`|`).
 */
// eslint-disable-next-line security/detect-non-literal-regexp -- fixed parts only
const SECRET_IN_NOTES = new RegExp(
  `(${SECRET_NAME}${SIGN}\\s*)([|>][-+]?(?:\\n[^\\S\\n]+.*)+|\\S.*)`,
  "gi"
);
/** A comma and a string that is no key: a second argument, the rest of a tuple. */
const NEXT_STRING = /,\s*(?=["'`])(?!["'`][^"'`\n]{1,60}["'`]\s*:)/.source;
/** In code a string can be handed over without a sign: `getenv("TOKEN", "x")`, `TOKEN ?? "x"`… */
const HANDED = `\\)?\\s*(?:${NEXT_STRING}|(?:\\|\\||\\?\\?|or\\b)\\s*(?=["'\`]))`;
/** …or stand on the next line (after a colon, three quotes open a docstring). */
const GAP = /(?:(?:(?<==)[\s(\\]*|(?<=:)\s*(?!"""|'''))(?=["'`])|[^\S\n]*(?=\S))/.source;
const QUOTED = /"(?:\\.|""|[^"\\\n])*"|'(?:\\.|''|[^'\\\n])*'|`(?:\\.|[^`\\\n])*`/.source;
/** The value is one of three: a string that is all of it, to its closing quote… */
const STRING = `(?:${QUOTED})(?=\\s*(?:[;)\\]}<>/#]|(?!${NEXT_STRING}),|$))`;
/** …an expression with a string in it (a default, a choice), up to the next key: JSON is one line… */
// eslint-disable-next-line security/detect-unsafe-regex -- both runs are bounded
const EXPRESSION = /(?:(?!,\s*["'`]?\w+["'`]?\s*[:=])[^"'`{};\n]){0,200}["'`].{0,200}[^\s"'`]*/
  .source;
/** …or a word without quotes: one with a digit in it, or alone at the end of its line. */
const CHAR = /[^\s"'(){}[\]<>]/.source;
const WORD = `(?:(?:bearer|basic) +)?(?:(?=${CHAR}{0,200}\\d)${CHAR}{6,}|${CHAR}{6,200}(?=$|<))(?<![,;])`;
// eslint-disable-next-line security/detect-non-literal-regexp -- fixed parts only
const SECRET_IN_CODE = new RegExp(
  `(${SECRET_NAME}(?:${SIGN}${GAP}|${HANDED}))(${STRING}|${EXPRESSION}|${WORD})`,
  "gim"
);
/**
 * Not a secret: nothing, or where one comes from (`${DB_PASSWORD}`, `process.env.TOKEN`,
 * `os.environ["TOKEN"]`).
 */
const NO_SECRET =
  /^(?:""|''|``|(["']?)\$\{\{?[\w\s.]+\}?\}\1|(?:process\.env|(?:os\.)?(?:environ(?:\.get)?|getenv))(?:\.\w+|[[(]["']\w+["'][\])]))[;,)]*$/;
/** The password inside a connection string: `postgres://user:password@host`. */
const URL_PASSWORD = /(:\/\/[^\s/:@"']*:)[^\s/@"']+(?=@)/g;

/**
 * Code as it may be indexed: typed passwords masked, and nothing of a file that holds a key.
 * `upsertChunks` refuses a key part by part, but in code one line can be longer than a part, and
 * a key cut in two is a key neither part shows.
 */
function withoutSecrets(text: string, file: string): string {
  const kind = credentialKind(redactUrlSecrets(text));
  if (kind) {
    logger.warn(
      { file, kind },
      "brain-ingest drive: this file holds a key; rotate it and remove it"
    );
    return "[not indexed: this file holds a key. Rotate it and remove it from the file.]";
  }
  const mask = (all: string, name: string, value: string) =>
    NO_SECRET.test(value) ? all : `${name}[redacted]`;
  const asNotes = (s: string) => s.replace(SECRET_IN_NOTES, mask);
  const noted = /\.(ya?ml|md|txt)$/i.test(file)
    ? asNotes(text)
    : // Its comments are notes; a longer one is data that happens to hold a sign.
      text.replace(/(?:#|\/[/*]).*/g, (c) => (c.length > 300 ? c : asNotes(c)));
  return noted.replace(SECRET_IN_CODE, mask).replace(URL_PASSWORD, "$1[redacted]");
}

/**
 * Files inside a zip worth reading: code, data and notes. No CSV: the team's data export is one
 * per table, customers' answers among them, and inside a zip nothing marks it as the export.
 */
const ZIP_TEXT_NAME = /\.(py|json|md|txt|html?|js|mjs|ya?ml)$/i;
/** Never read from an archive: hidden files, macOS metadata, and anything named like a secret. */
const ZIP_SKIP_NAME = /(^|[\\/])(\.|__MACOSX\/)|secret|credential|token|password|\.env/i;
/** A zip bigger than this is not a handover package, and is not downloaded. */
const ZIP_MAX_BYTES = 20 * 1024 * 1024;
/** At most this many files are read from one archive, none past 2 MB unpacked, 8 MB in all. */
const ZIP_MAX_FILES = 400;
const ZIP_MAX_FILE_BYTES = 2 * 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES = 8 * 1024 * 1024;

type ZipEntry = {
  internalStream(type: "uint8array"): ZipStream;
  /** The size its header claims. */
  _data: { uncompressedSize?: number };
};
type ZipStream = {
  on(event: "data", cb: (chunk: Uint8Array) => void): ZipStream;
  on(event: "error", cb: (err: Error) => void): ZipStream;
  on(event: "end", cb: () => void): ZipStream;
  resume(): ZipStream;
  pause(): ZipStream;
};

/**
 * One entry, unpacked while COUNTING the bytes that really come out, and stopped past `max`: a
 * zip's header can lie about an entry's size, the inflated stream cannot. `data` is null when it is
 * too big or unreadable; `size` is what came out either way.
 */
function readCapped(
  entry: ZipEntry,
  max: number
): Promise<{ data: Uint8Array | null; size: number }> {
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    const settle = (data: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      resolve({ data, size });
    };
    const stream = entry.internalStream("uint8array");
    stream
      .on("data", (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > max) {
          stream.pause();
          settle(null);
          return;
        }
        chunks.push(chunk);
      })
      .on("error", () => settle(null))
      .on("end", () => {
        const out = new Uint8Array(size);
        let at = 0;
        for (const c of chunks) {
          out.set(c, at);
          at += c.length;
        }
        settle(out);
      });
    stream.resume();
  });
}

/**
 * The text files inside a zip, each under its own path (`## engine/engine.py`), in path order and
 * cut like a spreadsheet's tabs: every file is there, the longest give way. What would be refused
 * as a Drive file of its own stays out, and so do chats. An archive that is empty, damaged or
 * locked with a password yields "" and lands with the other duds.
 *
 * A small zip that inflates to gigabytes (a zip bomb) costs at most the limits above: every byte
 * that really comes out counts, also of an entry that is then left out.
 */
export async function zipText(
  bytes: Uint8Array,
  isOutOfTime: () => boolean = () => false
): Promise<string> {
  // `jszip` already ships with `mammoth` (the .docx reader above); it is named in package.json so
  // this does not depend on mammoth keeping it.
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes).catch(() => null);
  const files = Object.values(zip?.files ?? {})
    .filter((f) => !f.dir && ZIP_TEXT_NAME.test(f.name) && !ZIP_SKIP_NAME.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const utf8 = new TextDecoder();
  // By their text: a package often holds a file twice (what it should make, what it made).
  const parts = new Map<string, string>();
  let missing = Math.max(0, files.length - ZIP_MAX_FILES);
  let unpacked = 0;
  for (const f of files.slice(0, ZIP_MAX_FILES)) {
    // Thrown, not cut short: half a package must not be filed as the whole. The next run reads it.
    if (isOutOfTime()) throw new Error("time-budget");
    const entry = f as unknown as ZipEntry;
    const max = Math.min(ZIP_MAX_FILE_BYTES, ZIP_MAX_TOTAL_BYTES - unpacked);
    // A header that admits it is too big is believed, so an honest big file costs nothing.
    const { data, size } =
      (entry._data.uncompressedSize ?? 0) > max
        ? { data: null, size: 0 }
        : await readCapped(entry, max);
    unpacked += size;
    if (!data) {
      missing += 1;
      continue;
    }
    const text = clean(utf8.decode(data));
    const name = f.name.split(/[\\/]/).pop() ?? "";
    if (
      !text ||
      parts.has(text) ||
      isJobApplication(name) ||
      isLegalInstrument(name) ||
      refusalOf(name, text) ||
      looksLikeWhatsAppExport(text)
    )
      continue;
    parts.set(text, `## ${f.name}\n${withoutSecrets(text, f.name)}`);
  }
  if (parts.size === 0) return "";
  const read = fitTabs(
    [...parts.values()],
    SHEET_TEXT_LIMIT,
    "[truncated: this file is longer than the brain indexes; open the zip for the rest]"
  );
  return missing === 0
    ? read
    : `${read}\n\n[left out of this zip: ${missing}, too big, damaged or past the first ${ZIP_MAX_FILES} files]`;
}

/** Why a file that was read gave no rows, in the words the run's summary counts them by. */
type NoRows =
  "empty" | "refusedAsPeopleList" | "refusedAsLegalMatter" | "refusedAsRecruiting" | "unusable";

/**
 * Files that were read and gave no rows, with the edit they were read at: not downloaded again
 * until someone edits them. On 2026-12-24 the 96 empty and refused files took 115 of a run's 120
 * seconds, every hour, and no run had reached the end of its queue since 1 December.
 *
 * ponytail: kept in the process, so a deploy reads them once more (about two runs). Store it if
 * that ever shows up as `stopped=time-budget` run after run. Exported for tests.
 */
export const gaveNothing = new Map<string, { edited: string; why: NoRows }>();

/**
 * How many distinct email addresses make a document a LIST OF PEOPLE rather than a
 * document that happens to mention some.
 *
 * Measured across every Drive document in the corpus on 2026-09-17, and the two groups do
 * not overlap remotely. The largest ordinary document — a "Team Members" page — carries
 * SIX. Everything above that is an export: 1,429 addresses in
 * `loveiq_audience1_completers_all.csv`, 533 in its opt-in twin, 121 in
 * `loveiq_audience2_abandoners.csv`, and 100 apiece in four `.json` fixtures. Twenty sits
 * in the gap with a wide margin on both sides.
 */
export const MAX_ADDRESSES_PER_DOC = 20;

// Bounded (an address is at most 64@255), or one long line without an @ takes minutes.
const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/g;

/**
 * Is this file a personal-data export?
 *
 * `brain_chunk` must never index user-level rows — survey answers, individual reports,
 * email addresses. That rule was written for the ingesters and then not enforced anywhere:
 * an audit on 2026-09-17 found three marketing audience exports sitting in Drive and fully
 * indexed, putting 2,083 real people's addresses into a corpus any team member can search
 * with one shared token.
 *
 * Counted on DISTINCT addresses across the whole document, not per chunk, because that is
 * the only level where the signal exists. A 2,400-character chunk of a CSV holds five to
 * nine addresses — indistinguishable from a calendar invite with nine guests.
 */
export function isPersonalDataExport(text: string): boolean {
  const seen = new Set<string>();
  for (const m of text.match(EMAIL_IN_TEXT) ?? []) {
    seen.add(m.toLowerCase());
    // Stop early: a 1,429-address CSV need not be fully de-duplicated to be recognised.
    if (seen.size > MAX_ADDRESSES_PER_DOC) return true;
  }
  return false;
}

/**
 * A FILING IN SOMEONE'S PRIVATE LEGAL PROCEEDING.
 *
 * The 2026-09-21 widening pulled a colleague's personal landlord dispute and a criminal
 * complaint into the corpus: 23 documents, 81 chunks, one owner — an eviction case
 * numbered 00 to 09, a Klageschrift, a Strafanzeige, an evidence schedule. None of it is
 * about LoveIQ, and all of it is about named third parties.
 *
 * A FILENAME RULE CANNOT COVER THIS and that is why the check is on the text. The case
 * folder is numbered rather than named — the files run 00 to 09 with terse German
 * suffixes, an overview, a demand, a draft, a checklist — so the documents that say
 * least about themselves are exactly the ones a title pattern misses.
 *
 * DRIVE ONLY. Never apply this to mail. Measured 2026-09-22: 45 gmail chunks contain
 * "Amtsgericht" or "Landgericht" and NOT ONE is litigation — 24 are plainly the German
 * register footer every company must carry in its email signature ("Amtsgericht
 * Charlottenburg HRB 282986"), and zero contain a proceeding word. The same rule that is
 * clean on 798 Drive documents would have refused 45 ordinary business threads.
 *
 * Measured against every Drive document before shipping: 23 selected, all one owner, and
 * NOT ONE of the three legal-compliance strategy papers — which cite the same statutes a
 * lawsuit does, and are exactly what we want found. Citing a statute is analysis; naming
 * a court is a proceeding.
 *
 * The durable fix is not code: a private matter should not sit in a Drive the service
 * account can read. This stops it being indexed meanwhile.
 */
const PRIVATE_LEGAL_MATTER =
  /\b(amtsgericht|landgericht|klageschrift|strafanzeige|r(ä|ae)umungsklage|prozesskostenhilfe|staatsanwaltschaft|zwangsvollstreckung)\b/i;
/**
 * THE OTHER HALF, AND IT IS THE HALF THAT LEAKED.
 *
 * The rule above reads the TEXT and looks for a court, which catches a filing. It does
 * not catch the letters AROUND a filing — a notice to quit, a payment demand, a formal
 * warning, a handover protocol, a resignation. Those name no court because no court is
 * involved yet, so nine documents and 21 chunks of the same private tenancy matter walked
 * straight back in after the content rule shipped on 2026-09-22 and had to be deleted by
 * hand a second time.
 *
 * I had this pattern already. It was used for the one-off deletion and never added to the
 * ingest, which is exactly the shape of half-done work that looks finished — the run log
 * said `refusedAsLegalMatter=12` and was telling the truth about twelve OTHER documents.
 *
 * Measured against all 813 Drive documents when it was written: the two rules together
 * select 23, every one of them from the same matter and one owner, and NOT ONE of the
 * three legal-compliance strategy papers, which are analysis we want found.
 *
 * TENANCY VOCABULARY WAS ADDED AFTER A THIRD ROUND, and the reason is the lesson. Naming
 * document TYPES — Kündigung, Mahnung, Abmahnung — leaves a tail, because the same matter
 * also produces an inspection note and a memo on why the other side's arguments fail, and
 * those are named after their subject rather than their type. Two more slipped through
 * and had to be deleted by hand. Words about renting a flat are the subject itself, so
 * they close the tail rather than chase it: measured across every Drive document they
 * select exactly those two, both the same owner, and a sexual-wellbeing company has no
 * legitimate paperwork about tenants, service charges or notice for personal use.
 */
const PRIVATE_LEGAL_NAME =
  /(klageschrift|klage_|r(ä|ae)umungsklage|strafanzeige|beweismittel|zahlungsaufforderung|mahnung|abmahnung|k(ü|ue)ndigung|nutzungsentsch|wohnungs(ü|ue)bergabe|inspektionsank|r(ä|ae)umungsauffor|konzept_r(ä|ae)umung|niederlegung_gesch|wohnung|mieter|vermieter|nebenkosten|eigenbedarf|untermiet|mietvertrag)/i;

export function isPrivateLegalMatter(text: string, name?: string): boolean {
  if (name && PRIVATE_LEGAL_NAME.test(name)) return true;
  return PRIVATE_LEGAL_MATTER.test(text);
}

/**
 * COPY WE WROTE OURSELVES, WEARING A CUSTOMER'S VOICE.
 *
 * The Drive sheet `Testimonials` has two sections: `## Strategically Created` — thirty
 * first-person quotes written by a copywriter, every `Given by User Name` cell blank —
 * and `## Authentic by Users`, which holds one. Chunking puts the heading in part 1 and
 * the quotes in parts 2 to 4, so a search that returns part 4 alone hands the reader
 * fluent praise with NOTHING marking it as invented. Asked what customers say about the
 * report, that is exactly what comes back.
 *
 * Detected on the TEXT, not the filename, so a rename does not defeat it, and on an
 * explicit self-label rather than a guess about tone — we are trusting the document's own
 * word for it. Measured 2026-09-23 across every Drive document: it matches that one file.
 * That is not a vacuous guard; it is a precise one, and it fires on the document that
 * caused the problem. The near misses are four sets of meeting notes DISCUSSING
 * testimonials, which say "sample testimonial" in passing and must not be marked.
 *
 * Marked rather than excluded, deliberately. The sheet is a real working document and the
 * team should be able to find it; what it must not do is pass for customer voice. Same
 * treatment the `report` source already gives shipped copy with `kind: "shipped"`.
 */
const AUTHORED_MARKETING =
  /##\s*strategically created|written by (us|a copywriter)|not (a )?real (customer|user)/i;
export function isAuthoredMarketingCopy(text: string): boolean {
  return AUTHORED_MARKETING.test(text);
}

/**
 * A KPI DEFINITION TABLE. THE NUMBERS IN IT ARE EXAMPLES.
 *
 * `Business Case` and `KPI Framework` are the same table, and `KPI Framework` still
 * carries its own column headers:
 *
 *   Layer, KPI, EXAMPLE, Source, Owner, Definition, Formula / Calculation, Why it matters
 *
 * The value column is literally named Example. €2,000.00 beside "Advertisement spent" is
 * an illustration of the metric, not a measurement of it — and the giveaway is that
 * 56.00% appears as BOTH the report-reopen rate and the refer-a-friend rate, which no
 * real pair of metrics does.
 *
 * Chunking is what makes this dangerous. The header lands in part 1 and the rows in parts
 * 4 and 5, so a search returning those alone hands back €11,400 revenue, 600 paid reports,
 * a 30% survey-to-paid conversion and an NPS of 8.6, formatted as a table, dated, and with
 * nothing marking them as a plan. Actuals are EUR 704.91 and 41 reports; we do not measure
 * NPS at all. Every one of those numbers is wrong in the flattering direction, which is
 * the worst way for a number to be wrong.
 *
 * Keyed on the `Formula / Calculation` column header rather than on a filename or a tone,
 * because that header is the thing that makes it a definition table. Measured across every
 * Drive document when this was written: it selected exactly two, both the same owner, the
 * Business Case and the KPI Framework. "Why it matters" alone was rejected as a signal — it
 * appears in 24 documents, most of them report copy.
 *
 * Marked, not excluded. A definition document is real and the team should find it; it
 * just must not be quotable as what happened.
 *
 * PER TAB when a spreadsheet mixes the two. The Business Case holds real monthly costs on
 * `Costs` beside the example table on `Core_KPI`, and a mark decided per file labelled the
 * costs as examples too. So from 2026-09-28 the tab was left out of the index altogether;
 * on 2026-10-05 Eman asked for it back. `markedParts` now splits such a sheet at its tab
 * headings first, so no part holds both kinds and only the example tab's parts are marked.
 */
const KPI_DEFINITION_TABLE = /formula\s*\/\s*calculation/i;
export function isIllustrativeFigures(text: string): boolean {
  return KPI_DEFINITION_TABLE.test(text);
}

/**
 * The parts of a document, each with whether it carries the example-figures mark.
 *
 * A spreadsheet whose tabs differ (some example tables, some real figures) is split at
 * the `## <tab>` headings `sheetText` writes before the usual length split, so a part
 * never straddles a real tab and an example one. Everything else is marked as a whole,
 * as before: the header is in part 1 and the figures in later parts, so the mark has to
 * reach parts that do not contain it.
 *
 * Only `sheetText` writes those headings: `sheetCell` keeps a cell from writing one.
 */
export function markedParts(
  name: string,
  text: string,
  isSheet: boolean
): Array<{ body: string; illustrative: boolean }> {
  const tabs = isSheet ? text.split(/\n\n(?=## )/) : [text];
  const marks = tabs.map(isIllustrativeFigures);
  if (marks.every((m) => m === marks[0])) {
    const illustrative = marks[0] ?? false;
    return splitBody([name, text].filter(Boolean).join("\n\n")).map((body) => ({
      body,
      illustrative,
    }));
  }
  return tabs.flatMap((tab, i) =>
    splitBody(i === 0 ? [name, tab].filter(Boolean).join("\n\n") : tab).map((body) => ({
      body,
      illustrative: marks[i]!,
    }))
  );
}

/** Why a document must stay out, judged on its name and text; null when it may go in. */
function refusalOf(name: string, text: string): NoRows | null {
  if (isPersonalDataExport(text)) return "refusedAsPeopleList";
  if (isPrivateLegalMatter(text, name)) return "refusedAsLegalMatter";
  // A candidate interview, recognised by Gemini's own summary. Meeting notes only: the
  // phrases are a hiring call's self-description, not a topic any document may mention.
  if (MEETING_NOTE_NAME.test(name) && isRecruitingConversation(text)) return "refusedAsRecruiting";
  return null;
}

export function docToRows(file: DriveFile, text: string, stampedAt: string): BrainRow[] {
  const name = (file.name ?? "").trim();
  if (!file.id || !name) return [];

  /**
   * REFUSED BEFORE ANYTHING IS BUILT. Returning no rows also means the file never enters
   * the walk's written-id set, so `sweepMissing` removes whatever was indexed before this
   * guard existed — the corpus repairs itself rather than needing a one-off delete.
   */
  const refused = refusalOf(name, text);
  if (refused) {
    logger.warn({ file: name, refused }, "brain-ingest drive: refusing a file");
    return [];
  }
  const edited = file.modifiedTime ?? file.createdTime ?? null;
  const at = momentOf(edited);
  const owner = file.owners?.[0]?.emailAddress ?? null;

  /**
   * A WhatsApp export is a conversation, not a document.
   *
   * Left to the normal path it becomes anonymous 2,400-character slices, every one
   * stamped with the FILE's modified date — so "what did we decide in July" cannot
   * work, because no chunk knows which day it covers. Cut it per day instead, the
   * same shape the Slack ingester produces.
   */
  if (looksLikeWhatsAppExport(text)) {
    return whatsappRows(file.id, name, file.webViewLink ?? null, text, stampedAt);
  }

  /**
   * TITLE THE MEETING NOTES AS MEETING NOTES.
   *
   * The title feeds the trigram index — it is half of what `brain_search` matches
   * on — and "Drive: LoveIQ Sync - 2026/08/28 08:59 CEST - Notes by Gemini"
   * contains no word anyone would use to ask for it. Measured before this change:
   * "action items from our recent meetings" ranked a dependency-bump commit above
   * the actual meeting notes, and the notes only appeared at all because retrieval
   * reserves slots per source.
   *
   * Gemini names every note "… - Notes by Gemini", so that is the detector. Other
   * Drive documents keep the neutral prefix rather than being mislabelled.
   */
  const isMeetingNote = MEETING_NOTE_NAME.test(name);
  // On the TITLE, because a title is the one field every search result shows and every
  // part of a split document carries. Putting it only in `meta` would leave the part that
  // actually holds the invented quotes looking exactly like customer words.
  const authored = isAuthoredMarketingCopy(text);
  const title =
    (isMeetingNote ? `Meeting notes: ${name}` : `Drive: ${name}`) +
    (authored ? " [copy we wrote ourselves, not customer words]" : "");

  const base: BrainRow = {
    source: SOURCE,
    source_id: `doc:${file.id}`,
    title,
    url: file.webViewLink ?? null,
    body: [name, text].filter(Boolean).join("\n\n"),
    meta: {
      kind: isMeetingNote ? "meeting-notes" : "drive-doc",
      ...(authored ? { authored: true } : {}),
      v: DRIVE_BUILDER_VERSION,
      owner,
      created: file.createdTime ?? null,
      edited,
      // When it was last written, as period_end: for a meeting note, when Gemini wrote it.
      ...(at ? { at } : {}),
    },
    updated_at: stampedAt,
    // The date the document last changed, so a note from today outranks one from
    // March on a scoring tie.
    period_end: dayOfMoment(at),
  };

  // Split rather than let the write path slice the tail off — a call note is
  // routinely longer than the 2,400-character ceiling.
  const marked = markedParts(name, text, file.mimeType === SHEET_MIME);
  const parts = marked.map((p) => p.body);

  /**
   * A GEMINI NOTE IS TWO DOCUMENTS IN ONE FILE: the structured decision record
   * (Summary, Details, Decisions/Aligned, Suggested next steps) and then the raw
   * transcript.
   *
   * That matters because `brain_search` collapses a document to its single
   * highest-scoring part. Measured across all 114 notes on four decision-shaped
   * questions, the winning part is a TRANSCRIPT part 24-46% of the time — so on
   * roughly a third of meetings the decision record is discarded at random and
   * "I give you 20 seconds because I also need to get shoes" is returned instead.
   *
   * Marking the halves lets the dedup prefer the record deterministically. The
   * transcript is not lost: `fetch_document` returns the whole file, which is why
   * this can be a preference rather than a reserved retrieval slot.
   *
   * The boundary is GOOGLE'S OWN divider, not a heuristic of ours — verified
   * present in 114 of 114 notes. Three files contain it twice, so the FIRST
   * occurrence wins. When it is absent the section is left unset rather than
   * guessed, and the run says so.
   */
  const dividerAt = isMeetingNote ? parts.findIndex((part) => TRANSCRIPT_DIVIDER.test(part)) : -1;
  if (isMeetingNote && dividerAt < 0) {
    logger.warn(
      { file: file.id, name },
      "brain-drive: meeting note has no transcript divider; leaving section unset"
    );
  }
  const sectionOf = (i: number): DriveSection | undefined =>
    dividerAt < 0 ? undefined : i <= dividerAt ? "summary" : "transcript";

  return marked.map(({ body, illustrative }, i) => {
    // On the TITLE for the same reason as `authored`: it is the field every result shows.
    const own = illustrative
      ? {
          title: `${base.title} [example figures from a KPI definition table, not measured]`,
          meta: { ...base.meta, illustrative: true },
        }
      : { title: base.title, meta: base.meta };
    // The first part says how many there are, so a document left with parts missing can be
    // told from a short one and read again (see the walk).
    return i === 0
      ? {
          ...base,
          title: own.title,
          body,
          meta: {
            ...own.meta,
            section: sectionOf(0),
            ...(parts.length > 1 ? { parts: parts.length } : {}),
          },
        }
      : {
          ...base,
          source_id: `${base.source_id}#${i + 1}`,
          title: `${own.title} (part ${i + 1} of ${parts.length})`,
          body,
          meta: { ...own.meta, part: i + 1, parts: parts.length, section: sectionOf(i) },
        };
  });
}

/** source_id → what is already indexed, for the incremental skip. */
async function knownDriveEdits(): Promise<
  Map<string, { edited: string; v: number; parts?: number }>
> {
  const out = new Map<string, { edited: string; v: number; parts?: number }>();
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const res = await supabaseFetch(
      `/rest/v1/brain_chunk?select=source_id,meta&source=eq.${SOURCE}&order=source_id.asc&limit=1000&offset=${offset}`
    );
    // Fails closed on an unreadable status AND on an unreadable body — a truncated
    // keep set is what the sweep deletes against. See chunkPage.
    const batch = await chunkPage<{
      source_id?: string;
      meta?: { edited?: unknown; v?: unknown; parts?: unknown } | null;
    }>("drive", res);
    for (const row of batch) {
      const edited = row.meta?.edited;
      const v = typeof row.meta?.v === "number" ? row.meta.v : 0;
      const parts = typeof row.meta?.parts === "number" ? row.meta.parts : undefined;
      if (row.source_id && typeof edited === "string")
        out.set(row.source_id, { edited, v, ...(parts ? { parts } : {}) });
    }
    if (batch.length < 1000) break;
  }
  return out;
}

/**
 * The stored part ids of one document — optionally only those on a given builder
 * version.
 *
 * WHY THE VERSION FILTER EXISTS. These ids go into the sweep's KEEP-set, and they
 * come from the database rather than from the file, so they include parts the file
 * no longer produces. A document that re-chunks SHORTER leaves a tail behind:
 * measured 2026-09-20, the Glossary went from 311 parts to 223 and the 88 orphans
 * survived every sweep, because the run after the rewrite found the file unchanged,
 * TOUCHED it, and re-protected all 311 ids. A shrinking file was therefore only
 * sweepable during the single run that shrank it, and the sweep runs once a day.
 *
 * Pass the current version at the touch site: a part left behind by an older, longer
 * version carries the older version, so filtering on it separates orphans from live
 * parts exactly. Do NOT pass it for a file the run never reached — its parts may
 * legitimately all be on an old version, and protecting none of them would delete
 * the document for being unread.
 */
function partIdsOf(
  known: Map<string, { edited: string; v: number; parts?: number }>,
  baseId: string,
  atVersion?: number
): string[] {
  const prefix = `${baseId}#`;
  return [...known.entries()]
    .filter(
      ([id, meta]) => id.startsWith(prefix) && (atVersion === undefined || meta.v === atVersion)
    )
    .map(([id]) => id);
}

/**
 * The Drive token, IMPERSONATING A PERSON where possible.
 *
 * This is the difference between seeing the company Drive and seeing a corner of
 * it. As its own identity the service account can only read what has been
 * explicitly shared with it -- measured on 2026-08-30: **24 documents**, against
 * 512 for a person. The other ~11,000 chunks in the corpus came from a one-off
 * local run under a human credential, and every production run since has been
 * saved from deleting them only by the sweep's majority guard.
 *
 * Delegation fixes that without anyone sharing a single folder by hand: read as the
 * workspace admin and Drive returns what THEY can see.
 *
 * Falls back to the service account's own token, so if delegation is unavailable
 * this is exactly as capable as before and never worse.
 */
const FOLDER_MIME = "application/vnd.google-apps.folder";

/**
 * Every file under the team's data export folder, at any depth (features/admin/server/
 * team-export.ts): one CSV per database table, customers' survey answers among them, and
 * whatever the team saves beside it. Found on 2026-10-11: since the export began on 10 Oct
 * the hourly walk had indexed about 38,000 chunks of it, against the decisions that keep
 * survey answers (2026-09-09) and orientation (2026-09-26) out of the corpus, and every
 * search slowed under the extra rows.
 *
 * Skipped like SKIP_FILE_IDS, so the files look absent and the sweep removes what was
 * indexed. Only folders the export's owner holds: anyone can share a folder carrying the same
 * tag (this repository is public), and following theirs would hand a stranger the walk's
 * clock. Bounded in time and size. Null when the folder cannot be checked within those
 * bounds: the walk then stops, because indexing the export by accident is worse than a
 * missed hour. Read with the walk's own login: one that cannot see the folder cannot see
 * its files either, and every exported file also carries TEAM_FILE_TAG for the rest.
 */
const MAX_EXPORT_FOLDERS = 50;

/**
 * Every file a Drive query matches, or null when any page was refused, unreadable, out of
 * time or past MAX_PAGES: a caller that needs the whole answer gets none rather than part.
 */
async function listAll(
  token: string,
  q: string,
  fields: string,
  isOutOfTime: () => boolean,
  extra = ""
): Promise<DriveFile[] | null> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (isOutOfTime()) return null;
    const res = await driveGet(
      token,
      `/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}` +
        `&pageSize=${PAGE_SIZE}${extra}` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "")
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      files?: DriveFile[];
      nextPageToken?: string;
    } | null;
    if (!json) return null;
    out.push(...(json.files ?? []));
    pageToken = json.nextPageToken;
    if (!pageToken) return out;
  }
  return null;
}

export async function teamExportFileIds(
  token: string,
  isOutOfTime: () => boolean = () => false
): Promise<Set<string> | null> {
  const list = (q: string) => listAll(token, q, "nextPageToken,files(id,mimeType)", isOutOfTime);
  const folders = await list(
    `properties has { key='${TEAM_FOLDER_TAG.key}' and value='${TEAM_FOLDER_TAG.value}' } ` +
      `and mimeType='${FOLDER_MIME}' and '${TEAM_EXPORT_OWNER}' in owners and trashed=false`
  );
  if (!folders) return null;
  const ids = new Set<string>();
  const queue = folders.map((f) => f.id).filter((id): id is string => Boolean(id));
  const seen = new Set<string>();
  while (queue.length) {
    const folder = queue.shift()!;
    if (seen.has(folder)) continue;
    if (seen.size >= MAX_EXPORT_FOLDERS) return null;
    seen.add(folder);
    const children = await list(`'${folder.replace(/'/g, "\\'")}' in parents and trashed=false`);
    if (!children) return null;
    for (const child of children) {
      if (!child.id) continue;
      ids.add(child.id);
      if (child.mimeType === FOLDER_MIME) queue.push(child.id);
    }
  }
  return ids;
}

/** A file the export wrote, wherever it is now: moved out of the folder, or the tag gone. */
export const isTeamExportFile = (f: DriveFile) =>
  f.properties?.[TEAM_FILE_TAG.key] === TEAM_FILE_TAG.value;

async function driveToken(oidcToken?: string | null): Promise<string | null> {
  const admin = (process.env.GOOGLE_WORKSPACE_ADMIN ?? "").trim();
  if (admin) {
    const delegated = await getDelegatedToken(admin, DRIVE_SCOPE, Date.now(), oidcToken);
    if (delegated) return delegated;
    logger.warn(
      { admin },
      "brain-ingest drive: could not impersonate the workspace admin, falling back to the " +
        "service account -- which sees only what has been shared with it"
    );
  }
  return getGoogleAccessToken(Date.now(), oidcToken);
}

/**
 * Vendor billing: a record of what we PAID, not of what we decided.
 *
 * A RULE HERE, DELIBERATELY, WHERE `SKIP_FILE_IDS` IS A LIST. The id list exists
 * because no size, folder or extension test separates a valuable pdf from a
 * throwaway one. Billing is the exception that survives that objection: the names
 * are machine-generated by the vendor, a new one arrives every month, and an id list
 * would be stale by the next billing cycle.
 *
 * WHY THEY GO. Measured 2026-09-19: 93 such files were in the corpus, and asking the
 * brain what was agreed about pricing IN OUR CALLS returned five Slack billing
 * statements and no meeting note at all — a one-page invoice has far higher term
 * density than a meeting transcript split across 48 parts, so it wins on vocabulary
 * every time. Nothing is lost: the same invoices arrive as email (170 of them), which
 * is where the September cost-sheet audit was built from, and the figures the team
 * actually works off live in the Business Case sheet.
 *
 * NARROW ON PURPOSE. Requires a pdf, the word at a boundary (so "invoicing" does not
 * match), AND one of two marks of a real vendor file rather than a document ABOUT
 * billing: a run of digits in the name — a vendor reference — or a name that is the
 * billing word and its numbering and nothing else.
 *
 * THE SECOND TEST EXISTS BECAUSE THE FIRST MISSED. `invoice 1.1.pdf` and
 * `invoice 1.2.pdf` survived the first rule and sat in the corpus as Amazon Rechnungen,
 * VAT boilerplate and all: the vendor put the reference number in the DOCUMENT, and
 * only the filename is known at listing time. A name with nothing left in it once the
 * word and the numbering are removed cannot be a document about invoicing, because a
 * document about invoicing has something to say in its title. Measured over all 705
 * Drive documents: the addition catches those two and nothing else.
 */
const BILLING_NAME = /(^|[_\s-])(invoice|receipt|rechnung|billing[_\s-]statement)([_\s-]|\d|\.)/i;
const BILLING_WORD = /invoice|receipt|rechnung|billing[_\s-]?statement/gi;
/**
 * The vendor's reference with no spelled-out word: `MT-INV00945830.pdf`.
 *
 * Five of these were in the corpus and three of them came back in the TOP TWELVE for
 * "what did we agree about pricing in our calls" — the exact question this whole rule
 * was written for, still answered with invoices a month after the first fix.
 */
const VENDOR_REF = /(^|[^a-z])inv[-_]?\d{4,}/i;
/**
 * WHAT IS DELIBERATELY NOT HERE: a name of nothing but digits.
 *
 * `5419031713.pdf` is a Google invoice and `726933.pdf` is a peer-reviewed paper on
 * sexual and relationship variables, 26 chunks of exactly the literature this company
 * exists to read. `18.01.161.20221004.pdf` is another. The filename cannot tell them
 * apart, and the rule runs at LISTING time — before anything is fetched — so there is
 * no content to appeal to. A "no words in the name" rule measured beautifully and
 * would have deleted both papers. The nine numeric invoices are one chunk each and
 * have never surfaced in a probe; the papers are worth far more than they cost.
 */
export function isVendorBilling(name?: string, mimeType?: string): boolean {
  if (mimeType !== PDF_MIME) return false;
  const n = (name ?? "").trim();
  if (VENDOR_REF.test(n)) return true;
  if (!BILLING_NAME.test(n)) return false;
  if (/\d{3,}/.test(n)) return true;
  const rest = n
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(BILLING_WORD, "")
    .replace(/[\d\s._\-()#]/g, "");
  return rest.length === 0;
}

/**
 * A JOB APPLICATION. The rule lives in `upsert.ts` now, so Gmail attachments, Slack
 * uploads and calendar titles apply the same one; re-exported for the callers and tests
 * that import it from here. History and the known edge are recorded there.
 */
export { isJobApplication };

/**
 * A zip or code file we don't take. Only our own accounts' go in: Drive also lists what people
 * outside the company share with a colleague, another company's code among it (24 Dec 2026). It
 * must not be too big either: 20 MB for a zip, 2 MB for code, as inside one. And no zip that calls
 * itself an old version: a handover folder keeps those beside the final one, and an answer from a
 * replaced engine is a wrong answer.
 */
function isUnwantedPackage(f: DriveFile): boolean {
  const zip = ZIP_MIMES.has(f.mimeType ?? "");
  if (!zip && !CODE_MIMES.has(f.mimeType ?? "")) return false;
  if (!isStaffEmail(f.owners?.[0]?.emailAddress)) return true;
  // Without a size this is NaN, which is not "at most" either.
  if (!(Number(f.size) <= (zip ? ZIP_MAX_BYTES : ZIP_MAX_FILE_BYTES))) return true;
  return zip && /\bold version\b/i.test(f.name ?? "");
}

/**
 * Files the walk indexes nothing from, judged on what the listing says about them.
 * Shared with `ingestFreshMeetingNotes`, so a note it writes is one the walk keeps.
 */
function excludedByListing(f: DriveFile, teamExport: ReadonlySet<string>): boolean {
  return (
    SKIP_FILE_IDS.has(f.id ?? "") ||
    teamExport.has(f.id ?? "") ||
    isTeamExportFile(f) ||
    isVendorBilling(f.name, f.mimeType) ||
    isJobApplication(f.name) ||
    isLegalInstrument(f.name) ||
    isUnwantedPackage(f)
  );
}

export async function ingestDrive(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false,
  /** Vercel's per-request identity token; see readVercelOidcToken(). Without it
   *  the keyless path cannot run, because the token is a request HEADER. */
  oidcToken?: string | null
): Promise<IngestResult> {
  if (!isGoogleConfigured()) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "google-not-configured" };
  }
  const token = await driveToken(oidcToken);
  if (!token) {
    return {
      source: SOURCE,
      rows: 0,
      swept: 0,
      skipped: `google-token-unavailable(${googleCredentialShape(oidcToken)})`,
    };
  }
  if (isOutOfTime()) return { source: SOURCE, rows: 0, swept: 0, skipped: "drive-time-budget" };

  // As the export's owner when that login can be made: the owner sees every file in the
  // folder, whoever made it, so what the colleague walks list is covered too. Otherwise the
  // walk's own login, which then cannot see the folder's files either.
  const ownerToken = (process.env.GOOGLE_WORKSPACE_ADMIN ?? "").trim()
    ? await getDelegatedToken(TEAM_EXPORT_OWNER, DRIVE_SCOPE, Date.now(), oidcToken)
    : null;
  const teamExport = await teamExportFileIds(ownerToken ?? token, isOutOfTime);
  if (!teamExport) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "team-export-check-failed" };
  }
  const known = await knownDriveEdits();
  const raw = await listDocs(token, isOutOfTime);
  /**
   * Meeting notes filed in a colleague's Drive, which the single-account listing
   * above cannot see. Additive and best-effort: if the directory is unreadable or a
   * colleague refuses, the walk proceeds with exactly what it had before.
   */
  const colleagues = await colleagueDocuments(
    new Set(raw.items.map((f) => f.id ?? "")),
    isOutOfTime,
    oidcToken
  );
  const resolved = await resolveShortcuts(token, [...raw.items, ...colleagues.items], isOutOfTime);
  // Filtered here rather than at fetch time so the ids never reach `toFetch`,
  // `touch` or `deferred` either: a skipped document must look absent to the
  // sweep, not merely unfetched, or the sweep would protect the rows we are
  // removing.
  const listed = {
    items: resolved.docs.filter((f) => !excludedByListing(f, teamExport)),
    /**
     * BOTH HALVES, because the sweep reads this. The colleague walk contributes a
     * colleague's whole Drive now, so a run that lost one mailbox to the clock or a
     * refused token would otherwise present ~100 live documents to the sweep as
     * deleted — not enough to trip the majority guard, so they would actually go.
     */
    complete: raw.complete && colleagues.complete && resolved.failed === 0,
    stopped:
      raw.stopped ??
      (!colleagues.complete
        ? "colleague-walk-incomplete"
        : resolved.failed > 0
          ? `shortcut-lookup-failed=${resolved.failed}`
          : undefined),
  };

  if (resolved.unreachable > 0 || resolved.skippedNonDoc > 0) {
    // Information, not a fault: a shortcut we cannot follow means the note lives
    // in someone else's Drive and they have not shared their folder.
    logger.info(
      { unreachable: resolved.unreachable, nonDocTargets: resolved.skippedNonDoc },
      "brain-ingest drive: some shortcut targets are not readable (their owner has not shared) or are not documents"
    );
  }

  // NOTHING SHARED IS NOT AN ERROR, and must not look like one. The service
  // account sees only what somebody shared with it, so an empty list on a fresh
  // setup is the expected state — reported as skipped so the ops alert does not
  // fire every night for a source nobody has enabled yet.
  // Nothing LISTED, not nothing left after the exclusions: a walk whose every file was
  // excluded must still reach the sweep, or what was indexed before stays forever.
  if (resolved.docs.length === 0) {
    return {
      source: SOURCE,
      rows: 0,
      swept: 0,
      skipped: listed.complete ? "drive-nothing-shared" : "drive-list-failed",
    };
  }

  const rows: BrainRow[] = [];
  const touch: string[] = [];
  const toFetch: DriveFile[] = [];
  /** Documents this run could not export. Tolerated up to a limit; see above. */
  const exportFailures: string[] = [];
  /** Files that gave no rows, by reason, this run or an earlier one. Counted so `docs=`
   *  minus the chunks it produced is an arithmetic identity, not a mystery. */
  const noRows: Record<NoRows, number> = {
    empty: 0,
    refusedAsPeopleList: 0,
    refusedAsLegalMatter: 0,
    refusedAsRecruiting: 0,
    unusable: 0,
  };
  let complete = listed.complete;
  let stopped: string | undefined = listed.stopped;
  const stop = (why: string) => {
    complete = false;
    stopped ??= why;
  };

  for (const file of listed.items) {
    const sourceId = `doc:${file.id}`;
    const edited = file.modifiedTime ?? file.createdTime ?? null;
    const seen = known.get(sourceId);
    // Parts of THIS edit only: a run that died between two upsert batches leaves the
    // later parts of a longer edit on the earlier one, and those must not count as there.
    const current = partIdsOf(known, sourceId, DRIVE_BUILDER_VERSION).filter(
      (id) => known.get(id)?.edited === seen?.edited
    );
    /**
     * A DOCUMENT MISSING PARTS IS READ AGAIN, though its edit date has not moved. Measured
     * 2026-10-16: "Scoring Config V5" held 1 of the 46 parts its text makes and "Funnel
     * Analysis" 1 of 2, and five more were single clipped parts. Nothing read them again,
     * because nothing about them in Drive changed. The first part now says how many there are.
     */
    const expected = seen?.parts
      ? Array.from({ length: seen.parts - 1 }, (_, i) => `${sourceId}#${i + 2}`)
      : null;
    const whole = !expected || expected.every((id) => current.includes(id));
    const nothing = gaveNothing.get(sourceId);
    if (edited && seen && seen.edited === edited && seen.v === DRIVE_BUILDER_VERSION && whole) {
      // Current version and edit only: an orphan part from a longer previous version, or
      // one a failed run left on an older edit, must look absent to the sweep, not be
      // confirmed by it.
      // Only the parts part 1 names: a surplus one is an orphan the sweep should clear.
      touch.push(sourceId, ...(expected ?? current));
    } else if (!seen && edited && nothing?.edited === edited) {
      // Only when nothing of it is stored: a stored document is read again until the sweep has
      // taken its rows, so one bad read cannot lose it.
      noRows[nothing.why] += 1;
    } else {
      toFetch.push(file);
    }
  }

  /**
   * NEWEST FIRST, because the loop below stops at the clock and so ORDER decides what
   * waits. In listing order a builder bump queued every rebuild ahead of documents
   * nobody had indexed yet: "KPI Framework", edited 2026-09-17 and readable to this
   * walk, was still absent on 2026-09-23 with 233 older files ahead of it for the v5
   * rebuild. New and edited files carry recent timestamps, so they now go out in the
   * next run; a version-only rebuild of an old file waits, which costs little because
   * its stored copy stays searchable until then.
   */
  const recency = (f: DriveFile) => f.modifiedTime ?? f.createdTime ?? "";
  toFetch.sort((a, b) => recency(b).localeCompare(recency(a)));

  /**
   * The files this run actually GOT TO, whatever came of them.
   *
   * Not the same as "produced rows". A document that was read and turned out empty,
   * or was refused as a list of people, belongs in here — it was reached, and the
   * decision not to index it is a decision, not an outage. Only files the loop never
   * arrived at are deferred to the sweep's keep-set below.
   */
  const reached = new Set<string>();

  for (const file of toFetch) {
    if (isOutOfTime()) {
      stop(`time-budget@fetch:${rows.length}rows`);
      break;
    }
    reached.add(`doc:${file.id}`);
    try {
      // A colleague's meeting note is readable only as that colleague.
      const readToken = colleagues.tokens.get(file.id as string) ?? token;
      const text = await docText(readToken, file.id as string, file.mimeType, isOutOfTime);
      // A file that yields no text -- a scanned pdf with no text layer, an empty
      // doc -- would otherwise be indexed as a chunk whose only content is its own
      // title, which then matches questions it cannot answer. Skipping lets the
      // sweep remove it if it was indexed before.
      const empty = !text.trim();
      const produced = empty ? [] : docToRows(file, text, stampedAt);
      // `docToRows` returns NOTHING for a file it refuses as a list of people. That
      // refusal is deliberate and silent, which is the problem: `docs=745` against 727
      // indexed documents could not be reconciled from outside, so a NEW gap would look
      // exactly like this known one.
      //
      // It also returns nothing for a file with no id or name, which is a DIFFERENT
      // thing and must not be counted under the same word -- one label for two states
      // is the exact complaint these counters exist to answer.
      if (produced.length === 0) {
        const why = empty ? "empty" : (refusalOf(file.name ?? "", text) ?? "unusable");
        noRows[why] += 1;
        gaveNothing.set(`doc:${file.id}`, { edited: recency(file), why });
      }
      rows.push(...produced);
    } catch (err) {
      // One unreadable document must not cost the rest of the run -- and it must
      // not cost the run's STATUS either, which is what calling stop() here did.
      logger.warn({ err, file: file.id }, "brain-ingest drive: export failed");
      // WHY it failed, not just which file. `docText` throws `export <status>` /
      // `download <status>`, and without that status the summary names three opaque
      // ids and the log line holding the reason has rolled off hours before anyone
      // reads them -- which is the same reasoning that put the ids here at all.
      const why = err instanceof Error ? err.message : String(err);
      exportFailures.push(`${file.id}(${why.slice(0, 60)})`);
      // NOT reached: nothing was read, so nothing was decided. Left in `reached`, the
      // daily sweep deleted the stored copy of a live document on a transient 5xx, and
      // for a file that always fails to export, every day for good.
      reached.delete(`doc:${file.id}`);
    }
  }

  /**
   * Judged in aggregate, like calendar and gmail already do.
   *
   * WHICH documents, not just that some failed: the ids land in
   * `cron_run.error_message` via the detail below whether or not the run is
   * called incomplete, because the log line above sits in a buffer that holds
   * hours and this cron runs hourly, so by the time anyone looks it has rolled
   * off. Drive file ids are opaque and already public in every chunk's url.
   */
  if (exportFailures.length > MAX_TOLERATED_EXPORT_FAILURES) {
    stop(`export-failed=${exportFailures.length}:${exportFailures[0]}`);
  }

  const written = await upsertChunks(rows);
  const writtenIds = new Set(rows.map((r) => r.source_id));
  /**
   * ONLY THE FILES THIS RUN NEVER REACHED.
   *
   * This used to defer every file in `toFetch` that produced no rows, which quietly
   * included the ones that WERE read and deliberately not indexed — an empty
   * document, or a file refused as a list of people. The empty-document branch above
   * says in as many words that skipping "lets the sweep remove it if it was indexed
   * before", and this is what stopped that from ever happening.
   *
   * Found 2026-09-19 by chasing the last spreadsheet that would not rebuild: "Discount
   * sheet" is an empty sheet, one tab, no rows. Its 14-character chunk had survived
   * since 31 August, protected on every single run, describing a document that holds
   * nothing.
   */
  const deferred = toFetch
    .filter((f) => !reached.has(`doc:${f.id}`))
    .flatMap((f) => [`doc:${f.id}`, ...partIdsOf(known, `doc:${f.id}`)])
    .filter((id) => !writtenIds.has(id));
  /**
   * NO TOUCH AT ALL. Drive is 16,117 rows, which is 161 confirm requests, and one of
   * them reliably exceeded the 8s timeout -- brain-drive failed at 14:52, 15:52 and
   * 16:52 on 2026-08-31 doing exactly this. A confirm pass that cannot finish inside
   * one invocation cannot be scheduled into working.
   *
   * `sweepMissing` deletes by the id set the walk collected, which is what the sweep
   * always meant. Every id here is one we know exists: rewritten, unchanged, or
   * deferred because the clock ran out.
   */
  const confirmed = [...touch, ...deferred];
  const touched = confirmed.length;

  // Only sweep when the LISTING was complete. A partial list makes existing
  // documents look deleted; a partial FETCH does not, because everything is either
  // rewritten or confirmed above. Once a day, not every run -- see shouldSweep.
  const sweeping = listed.complete && (await shouldSweep(SOURCE));
  // Recorded BEFORE the sweep: a throw after the record defers 20 hours, a throw
  // before it retried hourly forever.
  if (sweeping) await recordSweep(SOURCE);
  const swept = sweeping
    ? await sweepMissing(SOURCE, new Set([...writtenIds, ...confirmed]), {
        scopeKey: "owner",
        /**
         * Only the owners this run actually saw. The service account sees what
         * people share with it, so an owner leaves the listing when a folder is
         * unshared or an account is suspended — lost access, not deleted
         * documents. Without this their rows are swept whole, and 11 of the 15
         * owners here (775 rows, every external collaborator among them) sit
         * under the vanishing-scope heuristic's 5% floor, so nothing else
         * catches it.
         *
         * Built from `resolved.docs`, BEFORE the SKIP_FILE_IDS filter above: a
         * skipped document must still look absent to the sweep, and protecting
         * its owner would be the one way to undo that on purpose.
         */
        walkedScopes: new Set(
          resolved.docs
            .map((f) => f.owners?.[0]?.emailAddress)
            .filter((o): o is string => Boolean(o))
        ),
      })
    : 0;

  logger.info(
    {
      docs: listed.items.length,
      colleagueDocs: colleagues.items.length,
      colleaguesAsked: colleagues.asked,
      colleaguesRefused: colleagues.refused,
      shortcutsUnreachable: resolved.unreachable,
      written,
      touched,
      deferred: deferred.length,
      complete,
    },
    "brain-ingest drive"
  );
  // `complete` was logged and then dropped, so a walk that fetched one document of
  // three returned exactly the same object as one that fetched all three.
  return {
    source: SOURCE,
    rows: written + touched,
    swept,
    complete,
    // Drive's sweep gate is the LISTING, not the fetch -- see `sweepBlocked`.
    sweepBlocked: !listed.complete,
    detail:
      `docs=${listed.items.length} written=${written} touched=${touched} swept=${swept} ` +
      `complete=${complete}${stopped ? ` stopped=${stopped}` : ""}` +
      // Colleagues' files are appended to the listing, so without this the only way to
      // tell "none were found" from "the feature is not running" is a structured log
      // nobody reads. `asked` is printed even at zero for exactly that reason.
      //
      // Named `colleagueDocs`, not `colleagueNotes`: the walk stopped being about
      // meeting notes on 2026-09-21 and a label that still said "notes" while
      // reporting hundreds of documents would be read as a fault.
      ` colleagueDocs=${colleagues.items.length}/${colleagues.asked}asked` +
      (colleagues.refused > 0 ? ` colleaguesRefused=${colleagues.refused}` : "") +
      Object.entries(noRows)
        .map(([why, n]) => (n > 0 ? ` ${why}=${n}` : ""))
        .join("") +
      (exportFailures.length > 0
        ? ` exportFailed=${exportFailures.length}:${exportFailures.slice(0, 3).join(",")}`
        : ""),
  };
}

/** Three hourly walks back, so new notes still arrive quickly while the walk fails twice. */
const FRESH_NOTES_LOOKBACK_MS = 3 * 3_600_000;

const NOTE_FIELDS =
  "nextPageToken,files(id,name,mimeType,modifiedTime,createdTime,webViewLink," +
  "owners(emailAddress),properties)";

/**
 * NEW MEETING NOTES WITHIN TEN MINUTES, not within the hour.
 *
 * Measured 2026-10-11: notes reached Jarvis 29-62 minutes after Gemini wrote them (median
 * about 45), because the hourly walk above was their only reader. The 5 Oct sync was
 * searched 27 minutes before its notes were indexed.
 *
 * Asks Drive only for Gemini notes changed in the last three hours, as the walk sees them:
 * the walk's own login, plus what each colleague owns. Mark's calls are in his Drive alone
 * (7 of the last 12 notes on 2026-10-14). A note not stored at its current edit is read and
 * built exactly as the walk builds it, so the next walk finds it current and only touches
 * it. The walk's exclusions apply, the team export folder included. Only a note Gemini has
 * finished is written (see below).
 *
 * It never sweeps: the walk stays the authority and the only sweep. A rewritten note that
 * comes out shorter loses its leftover parts, as any rewrite does. A note reachable only
 * through a shortcut still waits for the walk.
 */
export async function ingestFreshMeetingNotes(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false,
  oidcToken?: string | null,
  nowMs: number = Date.now()
): Promise<IngestResult> {
  if (!isGoogleConfigured()) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "google-not-configured" };
  }
  const token = await driveToken(oidcToken);
  if (!token) {
    return {
      source: SOURCE,
      rows: 0,
      swept: 0,
      skipped: `google-token-unavailable(${googleCredentialShape(oidcToken)})`,
    };
  }

  const since = new Date(nowMs - FRESH_NOTES_LOOKBACK_MS).toISOString();
  const recent =
    `mimeType='${DOC_MIME}' and trashed=false and modifiedTime > '${since}' ` +
    `and name contains 'Notes by Gemini'`;
  const mailboxes = await domainMailboxes(oidcToken);
  const [own, ...theirs] = await Promise.all([
    listAll(
      token,
      recent,
      NOTE_FIELDS,
      isOutOfTime,
      "&includeItemsFromAllDrives=true&supportsAllDrives=true"
    ),
    ...(mailboxes ?? []).map(async (mailbox) => {
      const userToken = await getDelegatedToken(mailbox, DRIVE_SCOPE, Date.now(), oidcToken);
      if (!userToken) return null;
      const owned = `'${mailbox.replace(/'/g, "\\'")}' in owners and ${recent}`;
      const files = await listAll(userToken, owned, NOTE_FIELDS, isOutOfTime);
      return files ? { files, token: userToken } : null;
    }),
  ]);

  // As the walk reads them: the walk's own login first, then a colleague's note with theirs.
  const readWith = new Map<string, string>();
  const notes: DriveFile[] = [];
  const take = (files: DriveFile[], readToken: string) => {
    for (const f of files) {
      if (!f.id || readWith.has(f.id)) continue;
      if (!MEETING_NOTE_NAME.test(f.name ?? "") || excludedByListing(f, new Set())) continue;
      readWith.set(f.id, readToken);
      notes.push(f);
    }
  };
  take(own ?? [], token);
  for (const t of theirs) if (t) take(t.files, t.token);
  const unread = (own ? 0 : 1) + theirs.filter((t) => !t).length + (mailboxes ? 0 : 1);

  const stored = new Map<string, { edited: string | null; v: number }>();
  if (notes.length > 0) {
    const ids = notes.map((f) => `"doc:${f.id}"`).join(",");
    const res = await supabaseFetch(
      `/rest/v1/brain_chunk?select=source_id,edited:meta->>edited,v:meta->>v` +
        `&source=eq.${SOURCE}&source_id=in.(${encodeURIComponent(ids)})`
    );
    const got = await chunkPage<{ source_id?: string; edited?: string | null; v?: string | null }>(
      "drive",
      res
    );
    for (const r of got) {
      if (r.source_id) stored.set(r.source_id, { edited: r.edited ?? null, v: Number(r.v) });
    }
  }
  const stale = notes.filter((f) => {
    const seen = stored.get(`doc:${f.id}`);
    const edited = f.modifiedTime ?? f.createdTime ?? null;
    return !seen || seen.edited !== edited || seen.v !== DRIVE_BUILDER_VERSION;
  });

  const rows: BrainRow[] = [];
  const failures: string[] = [];
  let deferred = 0;
  let unfinished = 0;
  if (stale.length > 0) {
    /**
     * Only now, because it costs a login and a folder walk, and most runs read nothing.
     * Out of time, it is a deferral and not a failed check: a slow listing earlier in the
     * run must not page #brain with "team-export-check-failed".
     */
    let teamExport: Set<string> | null = null;
    if (!isOutOfTime()) {
      const ownerToken = (process.env.GOOGLE_WORKSPACE_ADMIN ?? "").trim()
        ? await getDelegatedToken(TEAM_EXPORT_OWNER, DRIVE_SCOPE, Date.now(), oidcToken)
        : null;
      teamExport = await teamExportFileIds(ownerToken ?? token, isOutOfTime);
      if (!teamExport && !isOutOfTime()) {
        return { source: SOURCE, rows: 0, swept: 0, skipped: "team-export-check-failed" };
      }
    }
    for (const file of stale) {
      if (!teamExport || isOutOfTime()) {
        deferred += 1;
        continue;
      }
      if (teamExport.has(file.id ?? "")) continue;
      try {
        const text = await docText(readWith.get(file.id!)!, file.id!, file.mimeType);
        /**
         * ONLY A NOTE GEMINI HAS FINISHED. Google ends its notes with this line, before the
         * transcript, and it was in 114 of 114 notes. A note without it may be a stub, and
         * a stub of a candidate call lacks the summary `docToRows` refuses one by, so it
         * would be indexed until the daily sweep. The walk still reads it within the hour.
         */
        if (!TRANSCRIPT_DIVIDER.test(text)) {
          unfinished += 1;
          continue;
        }
        rows.push(...docToRows(file, text, stampedAt));
      } catch (err) {
        logger.warn({ err, file: file.id }, "brain-ingest drive: fresh note export failed");
        failures.push(
          `${file.id}(${(err instanceof Error ? err.message : String(err)).slice(0, 60)})`
        );
      }
    }
  }
  const written = await upsertChunks(rows);

  return {
    source: SOURCE,
    rows: written,
    swept: 0,
    complete: unread === 0 && deferred === 0,
    detail:
      `notes=${notes.length} stale=${stale.length} written=${written}` +
      ` asked=${1 + (mailboxes?.length ?? 0)}` +
      (unread > 0 ? ` unread=${unread}` : "") +
      (deferred > 0 ? ` deferred=${deferred}` : "") +
      (unfinished > 0 ? ` unfinished=${unfinished}` : "") +
      (failures.length > 0
        ? ` exportFailed=${failures.length}:${failures.slice(0, 3).join(",")}`
        : ""),
  };
}
