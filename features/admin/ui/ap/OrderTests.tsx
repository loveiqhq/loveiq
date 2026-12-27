import type { SurveyQuestions } from "@features/admin/server/ap/survey";

import { Pills } from "./kit";
import { orderTests, type SurveyOrder } from "./surveyOrders";

/**
 * The question orders as stacked tests (Mark, sync of 25 Nov 2026): a row per test, its name and
 * when it ran, then a pill per half (surveyOrders.ts `orderTests`: Control and Variant, a version,
 * or With for the runs with micro-rewards), and a link to its readout where the page has one. A pill picks the order every chart, funnel and table on the
 * page counts in. The Survey 2.0 test's Control is the new order's runs from its switch-on.
 */
export function OrderTests({
  label,
  q,
  from,
  value,
  onChange,
}: {
  label: string;
  q: SurveyQuestions;
  /** The range's first day: after the question order test, its pills are just the orders. */
  from: string;
  value: SurveyOrder;
  onChange: (order: SurveyOrder) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      {orderTests(q, from).map((t) => (
        <div key={t.name} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="min-w-[190px] text-[13px] font-bold text-ap-ink">
            {t.name} <span className="font-normal text-ap-muted">· {t.when}</span>
          </span>
          <Pills label={t.name} value={value} onChange={onChange} options={t.options} />
          {t.readout && (
            <a
              href={t.readout}
              className="inline-flex min-h-11 items-center text-[13px] font-semibold text-ap-violet underline-offset-2 hover:underline"
            >
              See its readout
            </a>
          )}
        </div>
      ))}
    </div>
  );
}
