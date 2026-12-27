import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: vi.fn(),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));

import {
  buildCatalog,
  cleanComment,
  dateFieldsOf,
  groupOf,
  schemaOf,
  type CatalogTable,
} from "@features/admin/server/ap/catalog";
import {
  checkQuery,
  effectiveOrder,
  checkUnlock,
  clearExplorerCaches,
  maskForExplorer,
  posthogRows,
  productionRows,
  readableSql,
  Refused,
  signUnlock,
  type ExplorerQuery,
} from "@features/admin/server/ap/explorer";
import {
  berlinTime,
  defaultColumns,
  headerFilters,
  isIdColumn,
  msDuration,
} from "@features/admin/server/ap/explorer-spec";
import { DRAFTS } from "@features/admin/server/ap/field-drafts";
import { columnPrivacy, masker, MASKED } from "@features/admin/server/team-export";

const DEFS = {
  app_user: {
    properties: {
      id: { type: "integer", format: "bigint", description: "Note:\nThis is a Primary Key.<pk/>" },
      email: { type: "string", format: "text" },
      first_name: { type: "string", format: "text" },
      created_date_time: { type: "string", format: "timestamp with time zone" },
    },
  },
  survey_submission_answer: {
    description: "One row per answered question.",
    properties: {
      id: { type: "integer", format: "bigint", description: "Note:\nThis is a Primary Key.<pk/>" },
      survey_question_id: {
        type: "integer",
        format: "bigint",
        description:
          "Note:\nThis is a Foreign Key to `survey_question.id`.<fk table='survey_question' column='id'/>",
      },
      answer_text: { type: "string", format: "text" },
      created_date_time: { type: "string", format: "timestamp with time zone" },
    },
  },
  payment: {
    properties: {
      id: { type: "integer", format: "bigint", description: "<pk/>" },
      amount: { type: "number", format: "numeric" },
      status: { type: "string", format: "text", description: "Stripe status." },
      metadata: { format: "jsonb" },
      paid: { type: "boolean", format: "boolean" },
      created_date_time: { type: "string", format: "timestamp with time zone" },
    },
  },
  funnel_event: {
    properties: {
      visitor_id: { type: "string", format: "uuid", description: "<pk/>" },
      day: { type: "string", format: "date", description: "<pk/>" },
      event_type: { type: "string", format: "text", description: "<pk/>" },
    },
  },
  brain_chunk: { properties: { id: { type: "integer", format: "bigint" } } },
  rate_limits: { properties: { id: { type: "integer", format: "bigint" } } },
};

const catalog = buildCatalog(schemaOf(DEFS), []);
const table = (name: string) => catalog.find((t) => t.name === name) as CatalogTable;
const q = (over: Partial<ExplorerQuery> = {}): ExplorerQuery => ({
  dateField: "created_date_time",
  from: "2026-10-01",
  to: "2026-10-12",
  filters: [],
  columns: ["id"],
  sort: null,
  dir: "desc",
  page: 1,
  size: 50,
  cursor: null,
  ...over,
});

describe("data catalog", () => {
  it("reads the schema the export copies, with types, keys and joins", () => {
    expect(catalog.filter((t) => t.source === "production").map((t) => t.name)).toEqual([
      "survey_submission_answer",
      "funnel_event",
      "payment",
      "app_user",
    ]);
    const answer = table("survey_submission_answer");
    expect(answer.key).toEqual(["id"]);
    expect(answer.fields.find((f) => f.name === "survey_question_id")).toMatchObject({
      joins: "survey_question.id",
      pk: false,
      type: "bigint",
    });
    expect(answer.fields.find((f) => f.name === "created_date_time")?.type).toBe("timestamptz");
    expect(table("funnel_event").key).toEqual(["visitor_id", "day", "event_type"]);
    expect(
      cleanComment(
        "Note:\nThis is a Foreign Key to `app_user.id`.<fk table='app_user' column='id'/>"
      )
    ).toBe("");
  });

  it("lists the design's tables first, in its order, then the rest by group, A to Z", () => {
    const names = buildCatalog(
      schemaOf(
        Object.fromEntries(
          [
            "report_section_feedback",
            "admin_audit_log",
            "payment",
            "analytics_event",
            "survey_submission_answer",
            "report_price_quote",
            "funnel_event",
            "app_user",
            "survey_submission",
          ].map((name) => [name, { properties: { id: { format: "bigint" } } }])
        )
      ),
      []
    )
      .filter((t) => t.source === "production")
      .map((t) => t.name);
    expect(names).toEqual([
      "survey_submission",
      "survey_submission_answer",
      "funnel_event",
      "payment",
      "report_price_quote",
      "report_section_feedback",
      // People & email, then tracking, the admin tools last.
      "app_user",
      "analytics_event",
      "admin_audit_log",
    ]);
  });

  // Eman, 27 Dec 2026, as data protection officer: the team reads the Libido Blueprint's answers as
  // it reads LoveIQ's. The team's copy and Jarvis still leave them out.
  it("lists the Libido Blueprint's tables together, the licensed questionnaire wording never", () => {
    const tables = buildCatalog(
      schemaOf(
        Object.fromEntries(
          ["response", "contact", "request", "step", "payment", "text"].map((t) => [
            `libido_blueprint_${t}`,
            { properties: { id: { format: "uuid" } } },
          ])
        )
      ),
      []
    ).filter((t) => t.source === "production");
    expect(tables.map((t) => `${t.group}: ${t.name}`)).toEqual([
      "Libido Blueprint: libido_blueprint_contact",
      "Libido Blueprint: libido_blueprint_payment",
      "Libido Blueprint: libido_blueprint_request",
      "Libido Blueprint: libido_blueprint_response",
      "Libido Blueprint: libido_blueprint_step",
    ]);
  });

  it("groups tables and picks the date a range filters on", () => {
    expect(groupOf("report_price_quote")).toBe("Revenue");
    expect(groupOf("report_session")).toBe("Report");
    expect(groupOf("survey_partial_save")).toBe("Survey");
    expect(groupOf("admin_users")).toBe("Admin & tools");
    expect(groupOf("funnel_event")).toBe("Traffic");
    // The AI robots' page fetches (20261130120000) sit with the visits they are not.
    expect(groupOf("ai_robot_fetch")).toBe("Traffic");
    expect(groupOf("analytics_event")).toBe("Traffic");
    expect(groupOf("unlock_feedback")).toBe("People & email");
    expect(
      dateFieldsOf([
        { name: "saved_at", type: "timestamptz" },
        { name: "created_at", type: "timestamptz" },
      ])
    ).toEqual(["created_at", "saved_at"]);
    expect(table("funnel_event").dateFields).toEqual(["day"]);
  });

  it("groups the tables added since October with the product's, so they keep their joins", () => {
    expect(groupOf("guide_purchase")).toBe("Revenue");
    expect(groupOf("reader_return")).toBe("Report");
    expect(groupOf("cookie_consent_log")).toBe("Traffic");
    expect(groupOf("short_link")).toBe("Traffic");
    expect(groupOf("short_link_click")).toBe("Traffic");
    expect(groupOf("newsletter_subscriber")).toBe("People & email");
    expect(groupOf("newsletter_preference_event")).toBe("People & email");
    // The Funding Radar is the company's own tool, not the product.
    expect(groupOf("funding_run")).toBe("Admin & tools");
    const fk = (to: string) => ({
      format: "bigint",
      description: `<fk table='${to}' column='id'/>`,
    });
    const joined = buildCatalog(
      schemaOf({
        app_user: { properties: { id: { format: "bigint" } } },
        survey_submission: { properties: { id: { format: "bigint" }, user_id: fk("app_user") } },
        reader_return: { properties: { survey_submission_id: fk("survey_submission") } },
        newsletter_subscriber: {
          properties: { id: { format: "bigint" }, user_id: fk("app_user") },
        },
        admin_note: {
          properties: { id: { format: "bigint" }, submission_id: fk("survey_submission") },
        },
      }),
      []
    );
    const joins = (name: string) => joined.find((t) => t.name === name)?.joins;
    // As the Joins card's query lists them: the admin tools left out, nothing else.
    expect(joins("survey_submission")).toEqual(["app_user", "reader_return"]);
    expect(joins("app_user")).toEqual(["newsletter_subscriber", "survey_submission"]);
  });

  it("says how each table is fed today, and which nothing writes any more", () => {
    const feeds = buildCatalog(
      schemaOf(
        Object.fromEntries(
          [
            "unlock_feedback",
            "report_price_quote_arm_history",
            "waitlist_mapping",
            "newsletter_subscriber",
            "newsletter_preference_event",
            "funding_opportunity",
            "email_message_event",
            "survey_submission",
          ].map((name) => [name, { properties: { id: { format: "bigint" } } }])
        )
      ),
      []
    );
    const feed = (name: string) => feeds.find((t) => t.name === name)?.feed;
    // The "Why didn't you unlock?" email is off (last sends 3 Nov 2026), no quote's price list
    // has changed since 8 Oct 2026, the waitlist is retired, the newsletter switched off.
    for (const name of [
      "unlock_feedback",
      "report_price_quote_arm_history",
      "waitlist_mapping",
      "newsletter_subscriber",
      "newsletter_preference_event",
    ])
      expect(feed(name)).toBe("not in use");
    expect(feed("funding_opportunity")).toBe("scheduled jobs");
    expect(feed("email_message_event")).toBe("live · Email webhooks");
    expect(feed("survey_submission")).toBe("live");
  });

  it("tells purchases in GA4 and PostHog as they are counted now", () => {
    const outside = (source: string, name: string) =>
      catalog.find((t) => t.source === source && t.name === name)!;
    const ga4 = outside("ga4", "site_daily").description;
    // Measured 12 Dec 2026: 35 of 41 sales from 9 Sep to 4 Dec, 5 of 5 since; no test since 9 Sep.
    expect(ga4).toContain("from 9 Sep they are paid sales only");
    expect(ga4).toContain("every one since 5 Dec 2026");
    expect(ga4).not.toContain("half of the real sales");
    const posthog = outside("posthog", "events").description;
    expect(posthog).toContain("one for each paid sale");
    expect(posthog).not.toContain("mostly €0");
  });

  it("names Amazon SES as the email service since 5 Dec 2026, over the database's Resend notes", () => {
    // The database's own comments, as production has them (12 Dec 2026).
    const email = buildCatalog(
      schemaOf({
        email_message_event: {
          description: "Each email's sending … from the Resend webhook, by the stage …",
          properties: {
            resend_id: { format: "text", description: "Resend's id for the email." },
            stage: { format: "text", description: "Which email, as its campaign." },
          },
        },
        email_experiment_event: {
          description: "Written by /api/resend/webhook from the tags Resend echoes back.",
          properties: { n: { format: "integer" } },
        },
        resend_webhook_event: { properties: { svix_id: { format: "text" } } },
        reader_return: {
          description: "A reader back after their first visit, once per Berlin day.",
          properties: {
            via: { format: "text", description: "its link's utm_campaign or its Resend stage tag" },
          },
        },
      }),
      []
    );
    const t = (name: string) => email.find((x) => x.name === name)!;
    const f = (name: string, field: string) => t(name).fields.find((x) => x.name === field)!;
    for (const name of ["email_message_event", "email_experiment_event", "resend_webhook_event"]) {
      expect(t(name)).toMatchObject({ origin: "draft" });
      expect(t(name).description).toContain("Amazon SES's since");
      expect(t(name).description).toContain("5 Dec 2026");
    }
    expect(f("email_message_event", "resend_id").description).toContain("Amazon SES's since");
    // A table whose own note is right keeps it; only its wrong field is drafted over.
    expect(t("reader_return")).toMatchObject({ origin: "database" });
    expect(f("reader_return", "via")).toMatchObject({ origin: "draft" });
    expect(f("reader_return", "via").description).not.toContain("Resend");
    expect(f("email_message_event", "stage")).toMatchObject({ origin: "database" });
    // Resend is named only as what came before SES.
    const texts = Object.values(DRAFTS).flatMap((d) => [d.table ?? "", ...Object.values(d.fields)]);
    for (const text of texts.filter((x) => x.includes("Resend"))) expect(text).toContain("SES");
  });

  it("says what the Libido Blueprint's fields hold where the database doesn't", () => {
    // The fields without a comment in the database (staging, 27 Dec 2026).
    const bare = {
      libido_blueprint_response:
        "id created_at spec_version consent_version answers result utm_medium utm_campaign",
      libido_blueprint_contact:
        "response_id created_at email name country newsletter_optin optin_terms_version",
      libido_blueprint_request: "response_id kind created_at updated_at cancelled_at",
      libido_blueprint_step: "event_type first_seen utm_source utm_medium utm_campaign",
      libido_blueprint_payment:
        "id response_id created_at stripe_session_id currency status paid_at",
    };
    const tables = buildCatalog(
      schemaOf(
        Object.fromEntries(
          Object.entries(bare).map(([t, fields]) => [
            t,
            {
              properties: Object.fromEntries(fields.split(" ").map((x) => [x, { format: "text" }])),
            },
          ])
        )
      ),
      []
    ).filter((t) => t.source === "production");
    expect(tables).toHaveLength(5);
    expect(
      tables.flatMap((t) =>
        t.fields.filter((x) => !x.description).map((x) => `${t.name}.${x.name}`)
      )
    ).toEqual([]);
    // Typed words stay as typed, a name in them too: tagged as LoveIQ's comments are.
    expect(tables.flatMap((t) => t.fields.filter((x) => x.freeText).map((x) => x.name))).toEqual([
      "answers",
    ]);
  });

  it("writes ended tests and retired features in the past, and a €0 payment as no sale", () => {
    expect(DRAFTS.prepaid_report_access?.table).toMatch(/^Pay to start \(retired 27 Nov 2026\)/);
    expect(DRAFTS.funnel_event?.fields.offer).toContain(
      "until pay to start was retired on 27 Nov 2026"
    );
    expect(DRAFTS.funnel_event?.fields.landing_variant).toContain("retired on 27 Nov 2026");
    expect(DRAFTS.funnel_event?.fields.event_type).toContain("until it was retired on 27 Nov 2026");
    expect(DRAFTS.unlock_feedback?.table).toContain("off since 22 Oct 2026");
    expect(DRAFTS.unlock_feedback?.fields.subject_arm).toContain("ended with no winner");
    expect(DRAFTS.report_price_quote?.fields.experiment_group).not.toContain("now: A3 or B3");
    expect(DRAFTS.survey_submission?.fields.utm_tracker).toContain("after their tests ended");
    expect(DRAFTS.booking_event?.table).toMatch(/^Retired/);
    // Measured 12 Dec 2026: €0 rows are gifts, €0 choices, 100% codes and the feedback email's.
    expect(DRAFTS.payment?.table).toContain("A €0 row is not a sale");
    expect(DRAFTS.payment?.table).not.toContain("a €0 payment is a gifted unlock");
    expect(DRAFTS.payment?.fields.payment_method_type).toContain("amazon_pay or klarna");
    expect(DRAFTS.admin_submission_facts?.fields.has_payment).toContain("a €0 choice");
    // Its own definition reads a succeeded payment, €0 ones included: no "paid unlock".
    expect(DRAFTS.admin_submission_facts?.table).toContain(
      "a succeeded payment (€0 unlocks included)"
    );
    expect(DRAFTS.admin_submission_facts?.table).not.toContain("paid unlock");
    // Its column's comment in the database still says Resend: every send there was, and SES
    // takes any since 5 Dec 2026.
    expect(DRAFTS.unlock_feedback?.fields.sent_at).toContain("went through Resend");
    expect(DRAFTS.unlock_feedback?.fields.sent_at).toContain(
      "since 5 Dec 2026 goes through Amazon SES"
    );
  });

  it("describes every table still written to that had no description", () => {
    // The 21 live tables production's catalog left blank on 12 Dec 2026, and the retired
    // booking_event that survey_submission's joins still list.
    for (const name of [
      "answer_option",
      "scoring_result",
      "survey",
      "survey_question",
      "survey_question_mapping",
      "survey_submission_answer_options",
      "report_access_token",
      "report_share",
      "payment_item",
      "payment_webhook_event",
      "ap_team_user",
      "email_suppression",
      "invite_event",
      "resend_webhook_event",
      "waitlist_mapping",
      "admin_ap_saved_filter",
      "admin_audit_log",
      "admin_experiment",
      "admin_experiment_metric",
      "admin_field_note",
      "admin_users",
      "booking_event",
    ])
      expect(DRAFTS[name]?.table, name).toBeTruthy();
  });

  it("describes a field by the team's note, else the draft, else the database's comment", () => {
    const notes = [
      {
        source: "production",
        relation: "payment",
        field: "status",
        description: "Ours.",
        updated_by: "mb@loveiq.org",
        updated_at: "2026-10-13T10:00:00Z",
      },
      {
        source: "production",
        relation: "payment",
        field: "",
        description: "Our table.",
        updated_by: "mb@loveiq.org",
        updated_at: "2026-10-13T10:00:00Z",
      },
    ];
    const withNotes = buildCatalog(schemaOf(DEFS), notes).find((t) => t.name === "payment")!;
    expect(withNotes.fields.find((f) => f.name === "status")).toMatchObject({
      description: "Ours.",
      origin: "team",
      editedBy: "mb",
    });
    expect(withNotes).toMatchObject({ description: "Our table.", origin: "team" });
    // The draft for amount; nothing at all for paid.
    expect(withNotes.fields.find((f) => f.name === "amount")).toMatchObject({
      origin: "draft",
      description: "Amount charged, in euros.",
    });
    expect(withNotes.fields.find((f) => f.name === "paid")).toMatchObject({
      origin: "none",
      description: "",
    });
    expect(table("survey_submission_answer")).toMatchObject({ origin: "draft" });
  });

  it("lists the tables a table joins both ways: its own links, then the tables pointing to it", () => {
    const fk = (table: string) => ({
      format: "bigint",
      description: `<fk table='${table}' column='id'/>`,
    });
    const joined = buildCatalog(
      schemaOf({
        app_user: { properties: { id: { format: "bigint", description: "<pk/>" } } },
        payment: {
          properties: {
            id: { format: "bigint" },
            user_id: fk("app_user"),
            personal_report_id: fk("personal_report"),
            buyer_id: fk("app_user"),
            reviewed_by: fk("admin_users"),
            pricing_quote_id: fk("report_price_quote"),
            refund_id: fk("refund"),
          },
        },
        survey_submission: {
          properties: {
            id: { format: "bigint" },
            user_id: fk("app_user"),
            parent: fk("survey_submission"),
          },
        },
      }),
      []
    );
    const joins = (name: string) => joined.find((t) => t.name === name)?.joins;
    // The tables pointing back at it too, each once.
    expect(joins("app_user")).toEqual(["payment", "survey_submission"]);
    // In field order, each once, and no admin tool (refund is in no product group).
    expect(joins("payment")).toEqual(["app_user", "personal_report", "report_price_quote"]);
    // A key to its own table is not a join to another.
    expect(joins("survey_submission")).toEqual(["app_user"]);
    expect(table("survey_submission_answer").joins).toEqual(["survey_question"]);
  });

  it("writes stored days and times in Berlin time", () => {
    // Summer time, PostgREST's six decimals; winter time across midnight.
    expect(berlinTime("2026-10-13T08:52:11.123456+00:00", ", ")).toBe("13 Oct 2026, 10:52");
    expect(berlinTime("2026-12-31T23:30:00Z")).toBe("1 Jan 2027 00:30");
    expect(berlinTime("2026-09-02")).toBe("2 Sep 2026");
    expect(berlinTime("12345")).toBeNull();
  });

  it("flags personal fields as the team copy masks them", () => {
    expect(columnPrivacy("app_user", "email")).toBe("masked");
    expect(columnPrivacy("app_user", "first_name")).toBe("masked");
    expect(columnPrivacy("survey_submission_answer", "answer_text")).toBe("partly");
    expect(columnPrivacy("survey_partial_save", "answers")).toBe("partly");
    expect(columnPrivacy("payment", "amount")).toBeNull();
    expect(table("app_user").fields.find((f) => f.name === "email")?.privacy).toBe("masked");
  });
});

describe("explorer query checks", () => {
  const refuse = (t: CatalogTable, query: ExplorerQuery, masked = true) => {
    try {
      checkQuery(t, query, masked);
      return null;
    } catch (err) {
      expect(err).toBeInstanceOf(Refused);
      return (err as Error).message;
    }
  };

  it("keeps a masked reader from finding or ranking people by a personal field", () => {
    expect(
      refuse(
        table("app_user"),
        q({ filters: [{ column: "email", op: "contains", value: "gmail" }] })
      )
    ).toMatch(/needs the table unlocked/);
    expect(refuse(table("app_user"), q({ sort: "first_name" }))).toMatch(
      /needs the table unlocked/
    );
    expect(
      refuse(
        table("payment"),
        q({ filters: [{ column: "status", op: "eq", value: "someone@example.com" }] })
      )
    ).toMatch(/email address/);
    expect(
      refuse(
        table("payment"),
        q({ filters: [{ column: "status", op: "contains", value: "rpt_abc" }] })
      )
    ).toMatch(/report link/);
    // Unlocked, the same filter is allowed.
    expect(
      refuse(
        table("app_user"),
        q({ filters: [{ column: "email", op: "contains", value: "gmail" }] }),
        false
      )
    ).toBeNull();
  });

  it("closes the ways round the masked filters the security review found", () => {
    // Ranging over text brackets an address letter by letter without typing it.
    expect(
      refuse(table("payment"), q({ filters: [{ column: "status", op: "gt", value: "jane.doe" }] }))
    ).toMatch(/matched, not ranged/);
    expect(
      refuse(table("payment"), q({ filters: [{ column: "amount", op: "gt", value: "5" }] }))
    ).toBeNull();
    // Share and prepaid links are tokens too.
    expect(
      refuse(
        table("payment"),
        q({ filters: [{ column: "status", op: "contains", value: "rpts_abc" }] })
      )
    ).toMatch(/report link/);
    expect(
      refuse(
        table("payment"),
        q({ filters: [{ column: "status", op: "contains", value: "rpp_abc" }] })
      )
    ).toMatch(/report link/);
    // Searching inside text spells out, a letter at a time, what the mask hides: a report
    // link or an address inside a page address. Whole values only, until unlocked.
    const events = catalog.find((t) => t.source === "posthog" && t.name === "events")!;
    const inside = (t: CatalogTable, column: string, value: string, masked = true) =>
      refuse(
        t,
        q({
          dateField: t.source === "posthog" ? "timestamp" : "created_date_time",
          columns: [column],
          filters: [{ column, op: "contains", value }],
        }),
        masked
      );
    expect(inside(events, "properties.$pathname", "pt_Ab3")).toMatch(/matched whole/);
    expect(inside(table("payment"), "status", "succ")).toMatch(/matched whole/);
    expect(inside(events, "properties.$pathname", "pt_Ab3", false)).toBeNull();
    expect(
      refuse(table("payment"), q({ filters: [{ column: "status", op: "eq", value: "succeeded" }] }))
    ).toBeNull();
    // A personal date as the range.
    const profile = buildCatalog(
      schemaOf({
        user_profile: {
          properties: {
            id: { format: "bigint", description: "<pk/>" },
            birthday: { format: "date" },
          },
        },
      }),
      []
    )[0]!;
    expect(refuse(profile, q({ dateField: "birthday" }))).toMatch(/needs the table unlocked/);
  });

  it("escapes the one-letter wildcard, and never orders a masked page by a personal field", async () => {
    mockSupabaseFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-range": "*/0" }),
      json: async () => [],
    });
    await productionRows(
      table("payment"),
      q({ filters: [{ column: "status", op: "contains", value: "a_b" }] }),
      true,
      new Date()
    );
    expect(decodeURIComponent(mockSupabaseFetch.mock.calls[0]![0] as string)).toContain(
      "status=ilike.*a\\_b*"
    );
    const emailKeyed = buildCatalog(
      schemaOf({
        email_suppression: {
          properties: {
            email: { format: "text", description: "<pk/>" },
            reason: { format: "text" },
          },
        },
      }),
      []
    )[0]!;
    expect(
      effectiveOrder(emailKeyed, q({ dateField: null, columns: ["email", "reason"] }), true).column
    ).toBe("reason");
    expect(
      effectiveOrder(emailKeyed, q({ dateField: null, columns: ["email", "reason"] }), false).column
    ).toBe("email");
  });

  it("reads the newest first without a date range too, when the key says nothing about time", () => {
    const answers = buildCatalog(
      schemaOf({
        libido_blueprint_response: {
          properties: {
            id: { format: "uuid", description: "<pk/>" },
            created_at: { format: "timestamp with time zone" },
          },
        },
      }),
      []
    )[0]!;
    expect(effectiveOrder(answers, q({ dateField: null, columns: ["id"] }), true)).toEqual({
      column: "created_at",
      dir: "desc",
    });
  });

  it("masks whole a column that looks personal but no list classifies", () => {
    const t = buildCatalog(
      schemaOf({
        survey_x: {
          properties: {
            id: { format: "bigint", description: "<pk/>" },
            phone_hint: { format: "text" },
          },
        },
      }),
      []
    )[0]!;
    expect(t.fields.find((f) => f.name === "phone_hint")).toMatchObject({
      privacy: "masked",
      unlisted: true,
    });
  });

  it("refuses unknown fields and filters a type cannot take", () => {
    expect(refuse(table("payment"), q({ columns: ["id", "nope"] }))).toMatch(/no field nope/);
    expect(refuse(table("payment"), q({ dateField: "amount" }))).toMatch(/not a date field/);
    expect(
      refuse(table("payment"), q({ filters: [{ column: "metadata", op: "eq", value: "x" }] }))
    ).toMatch(/empty or not empty/);
    expect(
      refuse(table("payment"), q({ filters: [{ column: "metadata", op: "notnull", value: "" }] }))
    ).toBeNull();
    expect(
      refuse(table("payment"), q({ filters: [{ column: "amount", op: "gt", value: "ten" }] }))
    ).toMatch(/takes a number/);
    expect(
      refuse(table("payment"), q({ filters: [{ column: "paid", op: "gt", value: "1" }] }))
    ).toMatch(/yes or no/);
    expect(
      refuse(table("payment"), q({ filters: [{ column: "status", op: "eq", value: " " }] }))
    ).toMatch(/needs a value/);
    expect(refuse(table("payment"), q({ columns: [] }))).toMatch(/at least one column/);
  });

  it("writes the query as readable SQL with Berlin's day bounds", () => {
    const sql = readableSql(
      table("payment"),
      q({
        columns: ["id", "amount"],
        filters: [{ column: "status", op: "in", value: "succeeded, it's" }],
      }),
      true
    );
    expect(sql).toContain("created_date_time >= '2026-09-30T22:00:00.000Z'");
    expect(sql).toContain("created_date_time < '2026-10-12T22:00:00.000Z'");
    expect(sql).toContain("status IN ('succeeded', 'it''s')");
    expect(sql).toContain("ORDER BY created_date_time DESC NULLS LAST");
    expect(sql).toContain("LIMIT 50 OFFSET 0;");
  });
});

describe("explorer columns, as the design shows them", () => {
  const col = (format: string, description = "") => ({ format, description });
  // The submission facts view, its columns in the order the database lists them.
  const facts = buildCatalog(
    schemaOf({
      admin_submission_facts: {
        properties: {
          submission_id: col("bigint"),
          session_id: col("text"),
          user_id: col("bigint"),
          email: col("text"),
          status: col("text"),
          duration_ms: col("bigint"),
          created_date_time: col("timestamp with time zone"),
          archetype: col("text"),
          v5_archetype: col("text"),
          gender: col("text"),
          sexual_orientation: col("text"),
          relationship_status: col("text"),
          country: col("text"),
          utm_source: col("text"),
          utm_medium: col("text"),
          has_report: col("boolean"),
          has_payment: col("boolean"),
          was_resumed: col("boolean"),
        },
      },
    }),
    []
  )[0]!;
  const DESIGN = [
    "submission_id",
    "created_date_time",
    "status",
    "duration_ms",
    "archetype",
    "country",
    "utm_source",
    "has_report",
    "has_payment",
  ];

  it("opens the submission facts on the design's nine columns, other tables on their first nine", () => {
    expect(defaultColumns(facts)).toEqual(DESIGN);
    const submission = buildCatalog(
      schemaOf({
        survey_submission: {
          properties: {
            id: col("bigint", "<pk/>"),
            user_id: col("bigint", "<fk table='app_user' column='id'/>"),
            survey_id: col("bigint"),
            utm_tracker: col("text"),
            regeneration_url: col("text"),
            status: col("text"),
            start_date_time: col("timestamp with time zone"),
            duration_ms: col("bigint"),
            created_date_time: col("timestamp with time zone"),
          },
        },
      }),
      []
    )[0]!;
    // What survey_submission holds itself: utm_source is inside utm_tracker.
    expect(defaultColumns(submission)).toEqual([
      "id",
      "created_date_time",
      "status",
      "duration_ms",
      "utm_tracker",
    ]);
    const wide = {
      name: "payment",
      fields: Array.from({ length: 14 }, (_, i) => ({ name: `f${i}`, type: "text" })),
    };
    expect(defaultColumns(wide)).toEqual(wide.fields.slice(0, 9).map((f) => f.name));
  });

  it("opens the Libido Blueprint's answers on the answers, not on versions and hashes", () => {
    // The table's own order (staging, 27 Dec 2026).
    const order =
      "id created_at spec_version consent_version answers result consent_at report_token_hash report_version unlocked_at previous_response_id ai utm_source utm_medium utm_campaign";
    const response = {
      name: "libido_blueprint_response",
      fields: order.split(" ").map((name) => ({ name, type: "text" })),
    };
    expect(defaultColumns(response)).toEqual([
      "id",
      "created_at",
      "answers",
      "result",
      "ai",
      "unlocked_at",
      "utm_source",
    ]);
  });

  it("puts a filter in the header of the words and yes-or-no columns only, not on ids", () => {
    expect(
      facts.fields.filter((f) => DESIGN.includes(f.name) && headerFilters(f)).map((f) => f.name)
    ).toEqual(["status", "archetype", "country", "utm_source", "has_report", "has_payment"]);
    for (const f of [
      { name: "id", type: "bigint", pk: true },
      { name: "visitor_id", type: "text" },
      { name: "$session_id", type: "text" },
      { name: "uuid", type: "uuid" },
      { name: "parent", type: "text", joins: "survey_submission.id" },
      { name: "metadata", type: "jsonb" },
      { name: "tags", type: "text[]" },
      { name: "amount", type: "numeric" },
      { name: "created_at", type: "timestamptz" },
    ])
      expect(headerFilters(f), f.name).toBe(false);
    // A key that is not an id stays a category: funnel_event's step, GA4's channel.
    expect(headerFilters({ name: "event_type", type: "text", pk: true })).toBe(true);
    expect(headerFilters({ name: "channel", type: "text", pk: true })).toBe(true);
    // An id is not an amount: it stays left, as the design's does.
    expect(isIdColumn({ name: "submission_id", type: "bigint" })).toBe(true);
    expect(isIdColumn({ name: "duration_ms", type: "bigint" })).toBe(false);
  });

  it("writes duration_ms as the design does", () => {
    expect(msDuration(521_000)).toBe("8m 41s");
    expect(msDuration(662_400)).toBe("11m 02s");
    expect(msDuration(41_000)).toBe("41s");
    expect(msDuration(3_456)).toBe("3.5s");
    expect(msDuration(59_999)).toBe("1m 00s");
    expect(msDuration(3_723_000)).toBe("1h 02m 03s");
  });
});

describe("explorer unlock", () => {
  beforeEach(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key"));
  afterEach(() => vi.unstubAllEnvs());

  it("unlocks one table, for one admin, until it ends, and nothing tampered", () => {
    const now = Date.now();
    const token = signUnlock("mb@loveiq.org", "production.app_user", now + 60_000);
    expect(checkUnlock(token, "mb@loveiq.org", "production.app_user", now)).toBe(true);
    expect(checkUnlock(token, "mo@loveiq.org", "production.app_user", now)).toBe(false);
    expect(checkUnlock(token, "mb@loveiq.org", "production.payment", now)).toBe(false);
    expect(checkUnlock(token, "mb@loveiq.org", "production.app_user", now + 61_000)).toBe(false);
    const [body, sig] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ e: "mb@loveiq.org", t: "production.payment", x: now + 60_000 })
    ).toString("base64url");
    expect(checkUnlock(`${forged}.${sig}`, "mb@loveiq.org", "production.payment", now)).toBe(false);
    expect(checkUnlock(`${body}.x${sig}`, "mb@loveiq.org", "production.app_user", now)).toBe(false);
    expect(checkUnlock(null, "mb@loveiq.org", "production.app_user", now)).toBe(false);
  });
});

describe("explorer masking", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
    mockSupabaseFetch.mockReset();
    mockHogql.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("masks a row as the team copy does, and a JSON key no list knows by its whole column", () => {
    const key = Buffer.alloc(32, 1);
    const out = maskForExplorer(
      "app_user",
      {
        id: 1,
        email: "Someone@Example.com",
        first_name: "Ana",
        note: { instagram_handle: "@ana", plan: "full" },
      },
      () => masker(key),
      new Set()
    );
    expect(out.email).toMatch(/^masked-[0-9a-f]{12}$/);
    expect(out.first_name).toBe(MASKED);
    expect(out.note).toBe(MASKED);
    expect(out.id).toBe(1);
  });

  it("reads the question id it needs to mask an answer, then shows only the chosen columns", async () => {
    mockSupabaseFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-range": "0-1/2" }),
        json: async () => [
          { id: 1, answer_text: "ana@example.com", survey_question_id: 900 },
          { id: 2, answer_text: "Sometimes", survey_question_id: 15 },
        ],
      })
      // survey_question: the email, name and postcode questions
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { id: 900, frontend_qid: "00000" },
          { id: 901, frontend_qid: "00001" },
          { id: 902, frontend_qid: "15002" },
        ],
      });
    const r = await productionRows(
      table("survey_submission_answer"),
      q({ columns: ["id", "answer_text"] }),
      true,
      new Date("2026-10-13T12:00:00Z")
    );
    const path = mockSupabaseFetch.mock.calls[0]![0] as string;
    expect(path).toContain("select=id,answer_text,survey_question_id");
    expect(path).toContain("order=created_date_time.desc.nullslast,id.desc");
    expect(mockSupabaseFetch.mock.calls[0]![1]).toMatchObject({
      headers: { Prefer: "count=exact", Range: "0-49" },
    });
    expect(r.rows).toEqual([
      { id: 1, answer_text: MASKED },
      { id: 2, answer_text: "Sometimes" },
    ]);
    expect(r).toMatchObject({ total: 2, masked: true, columns: ["id", "answer_text"] });
  });

  it("shows what someone answered in the Libido Blueprint, and masks who they are", async () => {
    const libido = buildCatalog(
      schemaOf({
        libido_blueprint_response: {
          properties: {
            id: { format: "uuid", description: "<pk/>" },
            created_at: { format: "timestamp with time zone" },
            answers: { format: "jsonb" },
            report_token_hash: { format: "text" },
          },
        },
        libido_blueprint_contact: {
          properties: {
            response_id: { format: "uuid", description: "<pk/>" },
            created_at: { format: "timestamp with time zone" },
            email: { format: "text" },
            name: { format: "text" },
            country: { format: "text" },
          },
        },
      }),
      []
    );
    const read = async (name: string, columns: string[], row: Record<string, unknown>) => {
      mockSupabaseFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-range": "0-0/1" }),
        json: async () => [row],
      });
      const t = libido.find((x) => x.name === name)!;
      return (await productionRows(t, q({ dateField: "created_at", columns }), true, new Date()))
        .rows[0];
    };
    const answers = {
      "A1.1": 4,
      "PHQ-2.1": 0,
      C6: ["medication", "illness_pain"],
      "AI.1": "Work, and my mother moved in",
      "AI.1.M_question": "What changed first?",
      "INT.G": "woman",
    };
    expect(
      await read("libido_blueprint_response", ["id", "answers", "report_token_hash"], {
        id: "r1",
        answers: { ...answers, "AI.2": "Write to ana@example.com" },
        report_token_hash: "9f86d081",
      })
    ).toEqual({
      id: "r1",
      answers: { ...answers, "AI.2": expect.stringMatching(/^Write to masked-[0-9a-f]{12}$/) },
      report_token_hash: MASKED,
    });
    expect(
      await read("libido_blueprint_contact", ["response_id", "email", "name", "country"], {
        response_id: "r1",
        email: "ana@example.com",
        name: "Ana",
        country: "BA",
      })
    ).toEqual({
      response_id: "r1",
      email: expect.stringMatching(/^masked-[0-9a-f]{12}$/),
      name: MASKED,
      country: "BA",
    });
  });

  /** An answers page, then the personal questions the database has. */
  const answersThenQuestions = (
    answers: Array<Record<string, unknown>>,
    questions: Array<Record<string, unknown>>
  ) =>
    mockSupabaseFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-range": `0-${answers.length - 1}/${answers.length}` }),
        json: async () => answers,
      })
      .mockResolvedValueOnce({ ok: true, json: async () => questions });
  const REQUIRED = [
    { id: 900, frontend_qid: "00000" },
    { id: 901, frontend_qid: "00001" },
    { id: 902, frontend_qid: "15002" },
  ];

  it("masks the phone number a Yes to Survey 2.0's expert question carries, where that question exists", async () => {
    clearExplorerCaches();
    answersThenQuestions(
      [
        { id: 1, answer_text: "+49 151 2345678", survey_question_id: 903 },
        { id: 2, answer_text: "Sometimes", survey_question_id: 15 },
      ],
      [...REQUIRED, { id: 903, frontend_qid: "17004" }]
    );
    const r = await productionRows(
      table("survey_submission_answer"),
      q({ columns: ["id", "answer_text"] }),
      true,
      new Date("2026-11-24T12:00:00Z")
    );
    expect(mockSupabaseFetch.mock.calls[1]![0]).toContain('"17004"');
    expect(r.rows).toEqual([
      { id: 1, answer_text: MASKED },
      { id: 2, answer_text: "Sometimes" },
    ]);
  });

  it("opens on a database without the expert question, never without the email, name or postcode one", async () => {
    clearExplorerCaches();
    answersThenQuestions([{ id: 2, answer_text: "Sometimes", survey_question_id: 15 }], REQUIRED);
    const r = await productionRows(
      table("survey_submission_answer"),
      q({ columns: ["id", "answer_text"] }),
      true,
      new Date("2026-11-24T12:00:00Z")
    );
    expect(r.rows).toEqual([{ id: 2, answer_text: "Sometimes" }]);

    clearExplorerCaches();
    answersThenQuestions(
      [{ id: 2, answer_text: "Sometimes", survey_question_id: 15 }],
      [...REQUIRED.slice(0, 2), { id: 903, frontend_qid: "17004" }]
    );
    await expect(
      productionRows(
        table("survey_submission_answer"),
        q({ columns: ["id", "answer_text"] }),
        true,
        new Date("2026-11-24T12:00:00Z")
      )
    ).rejects.toThrow();
  });

  it("answers a page past the end with no rows, and a refused filter with its reason", async () => {
    mockSupabaseFetch.mockResolvedValueOnce({
      ok: false,
      status: 416,
      headers: new Headers({ "content-range": "*/12" }),
      json: async () => ({}),
    });
    const r = await productionRows(table("payment"), q({ page: 9 }), true, new Date());
    expect(r).toMatchObject({ rows: [], total: 12 });
    mockSupabaseFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: new Headers(),
      json: async () => ({}),
    });
    await expect(productionRows(table("payment"), q(), true, new Date())).rejects.toBeInstanceOf(
      Refused
    );
  });

  it("pages PostHog by time and masks report links in it", async () => {
    const events = catalog.find((t) => t.source === "posthog" && t.name === "events")!;
    mockHogql
      .mockResolvedValueOnce({
        ok: true,
        cut: false,
        rows: [
          ["2026-10-12T21:00:00.500000+02:00", "$pageview", "/report/rpt_secretToken123"],
          ["2026-10-12T20:00:00.250000+02:00", "$pageview", "/"],
        ],
      })
      .mockResolvedValueOnce({ ok: true, cut: false, rows: [[7]] });
    const r = await posthogRows(
      events,
      q({
        dateField: "timestamp",
        columns: ["event", "properties.$pathname"],
        size: 2,
        cursor: "2026-10-12T20:00:00.000Z",
      }),
      true,
      new Date()
    );
    const sql = mockHogql.mock.calls[0]![0] as string;
    expect(sql).toContain("timestamp < toDateTime64('2026-10-12 20:00:00.000', 3, 'UTC')");
    expect(sql).not.toContain("OFFSET");
    expect(r.rows).toEqual([
      { event: "$pageview", "properties.$pathname": `/report/${MASKED}` },
      { event: "$pageview", "properties.$pathname": "/" },
    ]);
    expect(r.next).toBe("2026-10-12T18:00:00.250Z");
    expect(r.total).toBe(7);
    await expect(
      posthogRows(events, q({ sort: "event", columns: ["event"] }), true, new Date())
    ).rejects.toThrow(/by time only/);
  });

  it("masks an identified reader's PostHog id whole, and every kind of report link", async () => {
    const events = catalog.find((t) => t.source === "posthog" && t.name === "events")!;
    mockHogql
      .mockResolvedValueOnce({
        ok: true,
        cut: false,
        rows: [
          // An address the text rule misses (a non-Latin domain): the id is masked whole.
          ["2026-10-12T21:00:00+02:00", "ana@bücher.de", "/r/rpts_Ab-1 then rpp_x9"],
          ["2026-10-12T20:00:00+02:00", "0192a7c4-anon", "/report/rpt_q"],
        ],
      })
      .mockResolvedValueOnce({ ok: true, cut: false, rows: [[2]] });
    const r = await posthogRows(
      events,
      q({ dateField: "timestamp", columns: ["distinct_id", "properties.$pathname"] }),
      true,
      new Date()
    );
    expect(r.rows[0]?.distinct_id).toMatch(/^masked-[0-9a-f]{12}$/);
    expect(
      events.fields.find((f) => f.name === "$session_id")?.privacy,
      "the session id opens the visit's recording: masked as the team copy masks it"
    ).toBe("masked");
    expect(r.rows[0]?.["properties.$pathname"]).toBe(`/r/${MASKED} then ${MASKED}`);
    expect(r.rows[1]).toEqual({
      distinct_id: "0192a7c4-anon",
      "properties.$pathname": `/report/${MASKED}`,
    });
  });

  it("masks whole, in the rows, a column that looks personal but no list classifies", async () => {
    const t = buildCatalog(
      schemaOf({
        survey_x: {
          properties: {
            id: { format: "bigint", description: "<pk/>" },
            phone_hint: { format: "text" },
            created_date_time: { format: "timestamp with time zone" },
          },
        },
      }),
      []
    )[0]!;
    mockSupabaseFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-range": "0-0/1" }),
      json: async () => [{ id: 1, phone_hint: "+49 170 1234567" }],
    });
    const r = await productionRows(t, q({ columns: ["id", "phone_hint"] }), true, new Date());
    expect(r.rows).toEqual([{ id: 1, phone_hint: MASKED }]);
  });

  it("lists PostHog's event id and its properties, the properties masked whole until unlocked", async () => {
    const events = catalog.find((t) => t.source === "posthog" && t.name === "events")!;
    // The key the Key chip names is a field the page lists.
    expect(events.key).toEqual(["uuid"]);
    expect(events.fields.find((f) => f.name === "uuid")).toMatchObject({ pk: true, privacy: null });
    expect(events.fields.find((f) => f.name === "properties")).toMatchObject({
      type: "jsonb",
      privacy: "masked",
    });
    const props = JSON.stringify({
      $set: { email: "ana@example.com", first_name: "Ana" },
      $current_url: "https://www.loveiq.org/report/rpt_secretToken123",
    });
    const read = () =>
      mockHogql
        .mockResolvedValueOnce({
          ok: true,
          cut: false,
          rows: [["2026-10-12T21:00:00+02:00", "0192a7c4-0000-7000-8000-000000000001", props]],
        })
        .mockResolvedValueOnce({ ok: true, cut: false, rows: [[1]] });
    const query = q({ dateField: "timestamp", columns: ["uuid", "properties"] });
    read();
    const masked = await posthogRows(events, query, true, new Date());
    expect(mockHogql.mock.calls[0]![0]).toContain("SELECT timestamp, uuid, properties FROM events");
    expect(masked.rows).toEqual([
      { uuid: "0192a7c4-0000-7000-8000-000000000001", properties: MASKED },
    ]);
    expect(JSON.stringify(masked)).not.toContain("ana@example.com");
    // Unlocked (an admin, with a logged reason), as stored, like the other personal fields.
    read();
    expect((await posthogRows(events, query, false, new Date())).rows[0]?.properties).toBe(props);
    // While masked nothing filters on it; JSON only ever filters on empty or not.
    const on = (op: "notnull" | "eq", masked: boolean) => () =>
      checkQuery(
        events,
        q({
          dateField: "timestamp",
          columns: ["uuid"],
          filters: [{ column: "properties", op, value: op === "eq" ? "x" : "" }],
        }),
        masked
      );
    expect(on("notnull", true)).toThrow(/unlocked/);
    expect(on("eq", false)).toThrow(/empty or not empty/);
    expect(on("notnull", false)).not.toThrow();
  });

  it("masks the PostHog session id whole while masked, and keeps filters off it", async () => {
    const events = catalog.find((t) => t.source === "posthog" && t.name === "events")!;
    mockHogql
      .mockResolvedValueOnce({
        ok: true,
        cut: false,
        rows: [["2026-10-12T21:00:00+02:00", "01920000-sess", "$pageview"]],
      })
      .mockResolvedValueOnce({ ok: true, cut: false, rows: [[1]] });
    const r = await posthogRows(
      events,
      q({ dateField: "timestamp", columns: ["$session_id", "event"] }),
      true,
      new Date()
    );
    expect(r.rows).toEqual([{ $session_id: MASKED, event: "$pageview" }]);
    expect(() =>
      checkQuery(
        events,
        q({
          dateField: "timestamp",
          columns: ["event"],
          filters: [{ column: "$session_id", op: "eq", value: "01920000-sess" }],
        }),
        true
      )
    ).toThrow(/unlocked/);
  });
});
