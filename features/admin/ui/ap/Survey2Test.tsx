import type { Table } from "@features/admin/server/ap/common";
import type { Survey2Readout } from "@features/admin/server/ap/survey2-test";

import { Card, DataTable, SectionHead } from "./kit";

/** The section's tables for the page's CSV, as the page shows them. */
export function survey2CsvTables(t: Survey2Readout): Array<{ name: string; table: Table }> {
  const tables: Array<[string, Table | null]> = [
    ["Survey 2.0 test", t.readout],
    ["Survey 2.0 test · read beside it", t.guards],
    ["Survey 2.0 test · pre-unlock by price", t.pre],
  ];
  return tables.flatMap(([name, table]) => (table ? [{ name, table }] : []));
}

/**
 * The Survey 2.0 test (registry #14; features/admin/server/ap/survey2-test.ts), ended on 17 Dec 2026
 * for Survey 2.0: per half, the runs that answered question 1 and how many finished, Survey 2.0
 * against the classic survey, then what it is read beside. The test's row in the question order
 * pills links here, as Traffic's Experiments section does.
 */
export default function Survey2Test({ t }: { t: Survey2Readout }) {
  return (
    <Card id="survey2-test" labelledBy="h-survey2-test">
      <SectionHead
        id="h-survey2-test"
        eyebrow={t.status}
        title="Survey 2.0 test"
        description="From 28 Nov 2026 until the test ended, half of the new survey runs got Survey 2.0 and half the classic survey; since then every new run gets Survey 2.0. It was decided by the share of runs that answered question 1 and went on to finish. Each run counts in the version it was asked, read from its questions, not in the half its session was dealt. Read from the switch-on to the test's end, or to the range's last day when that is earlier, whatever the range's first, without the team or anyone who paid before the survey."
      />
      {t.readoutWhy ? (
        <p className="m-0 text-sm leading-relaxed text-ap-muted">{t.readoutWhy}</p>
      ) : (
        t.readout && (
          <>
            <DataTable table={t.readout} minWidth={760} />
            <p className="m-0 text-[13px] leading-relaxed text-ap-ink">{t.verdict}</p>
          </>
        )
      )}
      <SectionHead
        id="h-survey2-beside"
        level={3}
        title="Read beside it"
        description="Per half, the surveys finished from runs begun during the test, to its end or the range's last day: their opt-in rate, median time and expert-talk requests, then what they paid for the pre-unlock in each half of the price tests that ran meanwhile."
      />
      {t.guardsWhy ? (
        <p className="m-0 text-sm leading-relaxed text-ap-muted">{t.guardsWhy}</p>
      ) : (
        <>
          {t.guards && <DataTable table={t.guards} minWidth={760} />}
          {t.pre && <DataTable table={t.pre} minWidth={620} />}
        </>
      )}
    </Card>
  );
}
