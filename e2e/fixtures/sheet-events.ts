import type { Page } from "@playwright/test";

/**
 * The rows sent to our own survey_sheet_event (app/api/survey-sheet-event), read where the page
 * sends them: its beacon, which every engine routes alike.
 */
export async function tapSheetRows(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __sheetRows: Record<string, unknown>[] };
    w.__sheetRows = [];
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      if (String(url).includes("/api/survey-sheet-event"))
        w.__sheetRows.push(JSON.parse(String(data)));
      return send(url, data);
    };
  });
}

export const sheetRows = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __sheetRows: Record<string, unknown>[] }).__sheetRows
  );

type Tapped = { name: string; props: Record<string, unknown> };

/**
 * Events read where PostHog is sent them (`window.__loveiqEventTap`, the persona walks' hook), as
 * e2e/report-gate-back.spec.ts reads them.
 */
export async function tapEvents(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __tapped: Tapped[];
      __loveiqEventTap: (name: string, props: Record<string, unknown>) => void;
    };
    w.__tapped = [];
    w.__loveiqEventTap = (name, props) => w.__tapped.push({ name, props });
  });
}

export const tapped = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      (window as unknown as { __tapped: Tapped[] }).__tapped
        .filter((e) => e.name === n)
        .map((e) => e.props),
    name
  );
