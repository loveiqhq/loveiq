import type { Table } from "@features/admin/server/ap/common";
import type { DetailsReadout } from "@features/admin/server/ap/details-test";

import { Card, DataTable, SectionHead } from "./kit";

/** The section's tables for the page's CSV, as the page shows them. */
export function detailsCsvTables(t: DetailsReadout): Array<{ name: string; table: Table }> {
  const tables: Array<[string, Table | null]> = [
    ["Last questions test", t.readout],
    ["Last questions test · read beside it", t.beside],
  ];
  return tables.flatMap(([name, table]) => (table ? [{ name, table }] : []));
}

/**
 * The test of Survey 2.0's last questions (features/admin/server/ap/details-test.ts): per version,
 * the runs that reached the last questions and how many finished, A against B, Before beside
 * them, then completion and the newsletter's yeses. The test's row in the question order pills
 * links here.
 */
export default function DetailsTest({ t }: { t: DetailsReadout }) {
  return (
    <Card id="details-test" labelledBy="h-details-test">
      <SectionHead
        id="h-details-test"
        eyebrow={t.status}
        title="Last questions test"
        description="From the minute its switch goes on, every new Survey 2.0 run gets version A or B of its last questions in the place of today's last page. A asks the email, the newsletter and the name, each on a screen of its own. B asks the name and email on one page, then the newsletter. Neither asks the country or postal code. It is decided by the share of the runs that reached the last questions and went on to finish, A against B. Each run counts in the version it was asked; one that left before the last questions counts in the version its session was dealt. Before is Survey 2.0's runs with today's last page, from 19 Dec 2026, 21:10, when it took its current form, to the switch-on. Read to the range's last day, whatever the range's first, without the team."
      />
      {t.readoutWhy ? (
        <p className="m-0 text-sm leading-relaxed text-ap-muted">{t.readoutWhy}</p>
      ) : (
        t.readout && (
          <>
            <DataTable table={t.readout} minWidth={680} />
            <p className="m-0 text-[13px] leading-relaxed text-ap-ink">{t.verdict}</p>
          </>
        )
      )}
      {t.beside && (
        <>
          <SectionHead
            id="h-details-beside"
            level={3}
            title="Read beside it"
            description="Per version: the runs that answered question 1 and how many finished, and how many of those who finished said yes to the newsletter."
          />
          <DataTable table={t.beside} minWidth={680} />
        </>
      )}
    </Card>
  );
}
