/**
 * Reports › Libido Blueprint, read as the page reads it (features/admin/server/ap/libido-blueprint.ts):
 * the survey's own tables, never ap_facts. What a reader does after their survey counts over the
 * surveys finished in the range; money counts on the day it moved. The tables are on staging only
 * until the launch.
 */
import { fmt } from "@features/admin/server/ap/format";
import { LIBIDO_MENU } from "@features/libido-blueprint/logic/payment";
import {
  CHOOSE_PRICE_CUSTOM_MAX_CENTS,
  CHOOSE_PRICE_CUSTOM_MIN_CENTS,
} from "@features/report/logic/choosePrice";

import type { FieldRegistry, FieldTable } from "./types";

const eur = (cents: number) => fmt("eur", cents / 100);
/** The sheet's tiles and the own amount's bounds, as the product sells them. */
const PICKS = `${LIBIDO_MENU.map((t) => `${eur(t.cents)} (${t.option})`).join(", ")}, or an own amount (custom) from ${eur(CHOOSE_PRICE_CUSTOM_MIN_CENTS)} to ${eur(CHOOSE_PRICE_CUSTOM_MAX_CENTS)}`;

/**
 * The team's own runs, as the page leaves them out: a details email of ours (the default of
 * ADMIN_TEST_EMAIL_REGEX) or a payment made with one (is_test).
 */
const TEAM = `team as (
    select response_id as id from libido_blueprint_contact where email ~* '^.+@loveiq\\.org$'
    union
    select response_id from libido_blueprint_payment where is_test)`;

/** The surveys finished in the range, by Berlin day, the team's runs left out. */
const FINISHED = `with
  ${TEAM},
  finished as (
    select r.id, r.unlocked_at, r.previous_response_id
      from libido_blueprint_response r
     where r.created_at >= (:from::timestamp at time zone 'Europe/Berlin')
       and r.created_at < ((:to + 1)::timestamp at time zone 'Europe/Berlin')
       and not exists (select 1 from team t where t.id = r.id))`;

/** Every checkout with its Berlin days, the team's runs left out; each query picks its days. */
const PAYMENTS = `with
  ${TEAM},
  payments as (
    select p.response_id, p.status, p.price_option, coalesce(p.amount_paid_cents, 0) as paid_cents,
           (p.created_at at time zone 'Europe/Berlin')::date as started_day,
           (p.paid_at at time zone 'Europe/Berlin')::date as paid_day
      from libido_blueprint_payment p
     where not exists (select 1 from team t where t.id = p.response_id))`;

const PROD = (table: string, columns: string, filters: string, watch?: string): FieldTable => ({
  source: "production",
  table,
  columns,
  filters,
  ...(watch ? { watch } : {}),
});
/** The team's copy leaves these out (`LIBIDO_PRIVATE_TABLES`), so the cards link to neither. */
const PRIVATE =
  "Not in the catalog or the raw data explorer: the team's copy of the data leaves the Libido Blueprint's answers, details and requests out.";
const T_RESPONSE: FieldTable = {
  ...PROD(
    "libido_blueprint_response",
    "id, created_at, unlocked_at, previous_response_id",
    "Period: by the Berlin day each survey was finished (created_at). No other filter reaches it: the Libido Blueprint is a product of its own.",
    "One row per finished survey; a retake is a row of its own. unlocked_at is set by the first payment and cleared by a full refund or an opened dispute."
  ),
  unlisted: PRIVATE,
};
const T_CONTACT: FieldTable = {
  ...PROD(
    "libido_blueprint_contact",
    "response_id, email, newsletter_optin",
    "The details screen of each survey. The email is read only to leave the team out, and never shown.",
    "One row per survey, kept apart from the answers."
  ),
  unlisted: PRIVATE,
};
const T_PAYMENT = PROD(
  "libido_blueprint_payment",
  "response_id, created_at, paid_at, status, price_option, amount_paid_cents, is_test",
  "Period: a checkout by the Berlin day it started (created_at), a payment by the day it was paid (paid_at). A test payment (is_test) leaves its whole run out.",
  "One row per Stripe checkout: a press at a new price opens a new one. status is pending, paid, expired, failed or refunded."
);
const T_REQUEST: FieldTable = {
  ...PROD(
    "libido_blueprint_request",
    "response_id, kind, price, cancelled_at",
    "The requests of the range's finished surveys that are still on (cancelled_at empty).",
    "One row per report and kind. Turning one off stamps cancelled_at; turning it on again clears it."
  ),
  unlisted: PRIVATE,
};

const LEFT_OUT =
  "The team's own runs are left out: a details email of ours (ADMIN_TEST_EMAIL_REGEX, @loveiq.org by default) or a payment made with one (is_test). The Libido Blueprint has no accounts, so the address is all there is.";
const AFTER =
  "Counted over the surveys finished in the range, whenever the payment came. Against the period before, its reports count only if they were open by the same age.";

export const fields: FieldRegistry = {
  "libido.finished": {
    label: "Surveys finished",
    what: "Libido Blueprint surveys finished in the range: sent from the details screen, the survey's last, and stored with their report. A retake counts again.",
    good: "up",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Rows of libido_blueprint_response created in the range (Berlin days)" },
    caveat: `Under 18s store nothing, so they never count. ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select count(*) as finished from finished;`,
    },
    related: ["libido.unlock-rate", "libido.retakes"],
  },
  "libido.checkouts": {
    label: "Checkouts started",
    what: "Checkouts opened from the price sheet in the range, on the day each started, whatever came of them. The line under it counts the readers behind them.",
    good: "up",
    stat: "Count",
    per: "per checkout (a reader can start more than one)",
    formula: { num: "Rows of libido_blueprint_payment created in the range (Berlin days)" },
    caveat: `A press at the same price while its checkout is still open (an hour) goes back to it; a new price opens a new one. A checkout counts on the day it started, whenever its survey was finished. ${LEFT_OUT}`,
    tables: [T_PAYMENT, T_CONTACT],
    query: {
      lang: "SQL",
      text: `${PAYMENTS}
select count(*) as checkouts, count(distinct response_id) as readers
  from payments
 where started_day between :from and :to;`,
    },
    related: ["libido.prices", "libido.revenue"],
  },
  "libido.unlocked": {
    label: "Reports unlocked",
    what: "Of the surveys finished in the range, those whose full report is open now: a payment opened it.",
    good: "up",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finished surveys of the range with unlocked_at set" },
    caveat: `A full refund or an opened dispute locks the report again, unless another payment keeps it open, so a refunded report no longer counts. ${AFTER} The payments made in the range are under Revenue. ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select count(*) filter (where unlocked_at is not null) as unlocked, count(*) as finished
  from finished;`,
    },
    related: ["libido.unlock-rate", "libido.revenue"],
  },
  "libido.unlock-rate": {
    label: "Unlock rate",
    what: "The share of the surveys finished in the range whose full report is open now. The line under it gives both counts.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys of the range with unlocked_at set",
      den: "Surveys finished in the range",
      mult: "× 100",
    },
    caveat: `A refunded report no longer counts. ${AFTER} ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select count(*) filter (where unlocked_at is not null) as unlocked,
       count(*) as finished,
       round(100.0 * count(*) filter (where unlocked_at is not null) / nullif(count(*), 0), 1) as unlock_pct
  from finished;`,
    },
    related: ["libido.unlocked", "libido.finished"],
  },
  "libido.revenue": {
    label: "Revenue",
    what: "What Stripe settled for the payments made in the range, on the day each was paid. The line under it counts them.",
    good: "up",
    stat: "Sum",
    per: "per payment",
    formula: {
      num: "Sum of amount_paid_cents of the payments paid in the range (status paid) ÷ 100",
    },
    caveat: `amount_paid_cents is what Stripe settled, tax included, after any promotion code. A payment refunded in full or disputed is no longer paid, so it drops out. A payment counts on the day it was paid, whenever its survey was finished. ${LEFT_OUT}`,
    tables: [T_PAYMENT, T_CONTACT],
    query: {
      lang: "SQL",
      text: `${PAYMENTS}
select count(*) as payments, sum(paid_cents) / 100.0 as revenue_eur
  from payments
 where status = 'paid' and paid_day between :from and :to;`,
    },
    related: ["libido.average", "libido.prices", "libido.refunds"],
  },
  "libido.average": {
    label: "Average paid",
    what: "Revenue divided by the payments made in the range: what a paying reader paid, on average.",
    good: "up",
    stat: "Average",
    per: "per payment",
    formula: {
      num: "Sum of amount_paid_cents of the payments paid in the range ÷ 100",
      den: "Payments paid in the range",
    },
    caveat: `A promotion code makes a payment smaller than the price picked, down to €0, and it still counts as one. ${LEFT_OUT}`,
    tables: [T_PAYMENT, T_CONTACT],
    query: {
      lang: "SQL",
      text: `${PAYMENTS}
select round(sum(paid_cents) / 100.0 / nullif(count(*), 0), 2) as average_eur, count(*) as payments
  from payments
 where status = 'paid' and paid_day between :from and :to;`,
    },
    related: ["libido.revenue", "libido.prices"],
  },
  "libido.refunds": {
    label: "Refunds",
    what: "Payments refunded in full or disputed, on the day they were paid. One refunded before it was confirmed counts on the day its checkout started.",
    good: "down",
    stat: "Count",
    per: "per payment",
    formula: {
      num: "Payments with status refunded, paid in the range (never confirmed: started in it)",
    },
    caveat: `The table keeps no time for the refund itself, so a refund made today shows on the day its payment was made. A dispute we win turns the payment back to paid. ${LEFT_OUT}`,
    tables: [T_PAYMENT, T_CONTACT],
    query: {
      lang: "SQL",
      text: `${PAYMENTS}
select count(*) as refunds
  from payments
 where status = 'refunded' and coalesce(paid_day, started_day) between :from and :to;`,
    },
    related: ["libido.revenue"],
  },
  "libido.newsletter": {
    label: "Newsletter opt-ins",
    what: "Of the surveys finished in the range, those that ticked the newsletter on the details screen. The line under it is their share of the finished surveys.",
    good: "up",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finished surveys of the range whose details have newsletter_optin" },
    caveat: `A retake asks again, so one person can count twice. ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select count(*) filter (where c.newsletter_optin) as opted_in, count(*) as finished
  from finished f
  left join libido_blueprint_contact c on c.response_id = f.id;`,
    },
    related: ["libido.finished"],
  },
  "libido.retakes": {
    label: "Retakes",
    what: "Of the surveys finished in the range, those by someone who had taken it before with the same email: their earlier report stays next to the new one. The line under it is their share.",
    good: "up",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finished surveys of the range with previous_response_id set" },
    caveat: `Matched by the details screen's email when the retake is sent. When the earlier report is deleted the link goes with it, and the retake counts as a first run. ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select count(*) filter (where previous_response_id is not null) as retakes, count(*) as finished
  from finished;`,
    },
    related: ["libido.finished"],
  },
  "libido.prices": {
    label: "Price picks",
    what: `The price picked on the sheet: ${PICKS}. Per pick: the checkouts started in the range, the payments made in it and their revenue.`,
    stat: "Count",
    per: "per checkout, and per payment",
    formula: {
      num: "Checkouts started in the range, and payments paid in it, by price_option",
    },
    caveat: `Nothing opens the report for €0. A checkout counts on the day it started and a payment on the day it was paid, so a pick's payments can outnumber its checkouts. The totals are the Checkouts started and Revenue tiles. ${LEFT_OUT}`,
    tables: [T_PAYMENT, T_CONTACT],
    query: {
      lang: "SQL",
      text: `${PAYMENTS}
select price_option,
       count(*) filter (where started_day between :from and :to) as checkouts,
       count(*) filter (where status = 'paid' and paid_day between :from and :to) as paid,
       coalesce(sum(paid_cents) filter (where status = 'paid' and paid_day between :from and :to), 0) / 100.0 as revenue_eur
  from payments
 group by 1
 order by 1;`,
    },
    related: ["libido.checkouts", "libido.revenue"],
  },
  "libido.requests": {
    label: "Requests",
    what: "What readers of the range's finished surveys asked for on the report's last pages, still on: a reminder to retake the test, word when the stress guide or the therapist card is ready, and the Novelty and Play guide, not written yet, at the price they chose.",
    good: "up",
    stat: "Count",
    per: "per report (one of each kind)",
    formula: { num: "Requests of the range's finished surveys with cancelled_at empty, by kind" },
    caveat: `The cards are on the paid pages, so only unlocked reports ask. Counted over the surveys finished in the range, whenever the request was made. ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_REQUEST, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select q.kind, count(*) as active
  from finished f
  join libido_blueprint_request q on q.response_id = f.id
 where q.cancelled_at is null
 group by 1
 order by 1;`,
    },
    related: ["libido.novelty-prices", "libido.unlocked"],
  },
  "libido.novelty-prices": {
    label: "Novelty and Play guide: price chosen",
    what: "The prices readers chose when they asked for the Novelty and Play guide, which isn't written yet: how many chose each, and the average under the table.",
    stat: "Count",
    per: "per request",
    formula: {
      num: "Active novelty_guide requests of the range's finished surveys, by the price chosen",
    },
    caveat: `The price is kept as the reader saw it (“€3,99”, “€12”) and read as euros and cents, so €3,99 and €3.99 are one row. The average is over the requests with a price. ${LEFT_OUT}`,
    tables: [T_RESPONSE, T_REQUEST, T_CONTACT, T_PAYMENT],
    query: {
      lang: "SQL",
      text: `${FINISHED},
  chosen as (
    select round(replace(regexp_replace(q.price, '[^0-9,.]', '', 'g'), ',', '.')::numeric, 2) as price_eur
      from finished f
      join libido_blueprint_request q on q.response_id = f.id
     where q.kind = 'novelty_guide' and q.cancelled_at is null)
select price_eur, count(*) as requests, (select round(avg(price_eur), 2) from chosen) as average_eur
  from chosen
 group by 1
 order by 1;`,
    },
    related: ["libido.requests"],
  },
};
