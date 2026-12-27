import type { Table } from "@features/admin/server/ap/common";
import type { MicroRewardsReadout } from "@features/admin/server/ap/micro-rewards-test";

import { Card, DataTable, SectionHead } from "./kit";

/** The section's tables for the page's CSV, as the page shows them. */
export function microRewardsCsvTables(
  t: MicroRewardsReadout
): Array<{ name: string; table: Table }> {
  const tables: Array<[string, Table | null]> = [
    ["Micro-rewards test", t.readout],
    ["Micro-rewards test · completion", t.beside],
    ["Micro-rewards test · pre-unlock", t.pre],
  ];
  return tables.flatMap(([name, table]) => (table ? [{ name, table }] : []));
}

/**
 * The micro-rewards test (features/admin/server/ap/micro-rewards-test.ts): per half, the runs that
 * answered question 1 and how many reached question 10, with against without, then completion and
 * the paid pre-unlock rate. The test's row in the question order pills links here.
 */
export default function MicroRewardsTest({ t }: { t: MicroRewardsReadout }) {
  return (
    <Card id="micro-rewards-test" labelledBy="h-micro-rewards-test">
      <SectionHead
        id="h-micro-rewards-test"
        eyebrow={t.status}
        title="Micro-rewards test"
        description="From the minute its switch goes on, half of the new Survey 2.0 runs see how others answered six of its questions, right after answering each. That half asks three of its questions later and shows no Science sheet. The halves are drawn apart from the last questions test. It is decided by the share of the runs that answered question 1 and reached question 10, with against without: questions 1 to 10 are the same in both halves. Each run counts in the half its session was dealt, if it began while the switch was on. Read to the range's last day, whatever the range's first, without the team."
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
            id="h-micro-rewards-beside"
            level={3}
            title="Read beside it"
            description="Per half: the runs that answered question 1 and how many finished, and of the finished surveys, how many paid the pre-unlock."
          />
          <DataTable table={t.beside} minWidth={520} />
          {t.pre ? (
            <DataTable table={t.pre} minWidth={520} />
          ) : (
            t.preWhy && <p className="m-0 text-sm leading-relaxed text-ap-muted">{t.preWhy}</p>
          )}
        </>
      )}
    </Card>
  );
}
