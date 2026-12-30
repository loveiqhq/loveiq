/**
 * First drafts of what the main production tables and fields hold, checked against the data
 * on 13 Oct 2026 (the values listed are the ones in use then); the email, payment, retired and
 * undescribed tables' again on 12 Dec 2026. The catalog shows them until the team writes its own
 * (admin_field_note), and the database's own comments where there is no draft. Written for the
 * team, not for engineers: what a field means, not how it is built.
 */
import { rangeLabel, SURVEY_TRACKING_FROM } from "./filters";

const TRACKING_DAY = rangeLabel(SURVEY_TRACKING_FROM, SURVEY_TRACKING_FROM);

export interface TableDraft {
  /** None: the database's own comment on the table stands. */
  table?: string;
  fields: Record<string, string>;
}

export const DRAFTS: Record<string, TableDraft> = {
  survey_submission: {
    table:
      "One row per finished survey: a row is written only when the survey is submitted, so status is always completed (unfinished surveys are in survey_partial_save). The spine that joins answers, scores, reports and payments.",
    fields: {
      id: "Submission id.",
      user_id: "The person, in app_user (where the email is).",
      survey_id: "Which assessment was taken.",
      utm_tracker: `Captured at entry, as JSON text: UTM tags, Google Ads click ids (gclid, gbraid, wbraid) and its network and match type, Meta's click id (fbclid) and the name of the site the visit came from (referrer_host, both from ${TRACKING_DAY}), and the arms of the tests the run met: landing_variant, question_order_arm, contact_question_arm (the email question) and gate_reveal_arm (the pre-unlock page). The last three are still stamped after their tests ended (21 Nov, 4 Nov and 26 Nov 2026), with the version everyone now gets or the next test's arm.`,
      regeneration_url: "Link that rebuilds the report.",
      status: "Always completed.",
      start_date_time: "When the survey was started.",
      created_date_time:
        "When the finished survey reached us: the submission time every count uses.",
      duration_ms: "Time from start to submit, in milliseconds.",
      session_id: "The survey session: joins survey_behavior_event and survey_partial_save.",
      marketing_opt_in: "Said yes to marketing email in the survey.",
      marketing_opt_in_at: "When that yes was given.",
      marketing_opt_in_terms_version: "The terms that yes was given under.",
      consent_at: "When the person confirmed their age and accepted the terms (stamped on submit).",
      terms_version: "The version of the terms the person accepted.",
      posthog_session_id:
        "The visit in PostHog, which opens its recording (kept 30 days); empty when none was made.",
      hotjar_user_id: "Hotjar's visitor id: nothing new since Hotjar was removed on 10 Aug 2026.",
      option_order:
        "The order answer options were shown in, for questions that shuffle them (from 11 Sep 2026).",
      state_of_desire_opt_in_at:
        "When the person ticked the State of Desire box (email me a 5€ off code); empty when not.",
      state_of_desire_opt_in_version: "The version of the box's words that tick was given under.",
      updated_date_time: "Last change to the row.",
    },
  },
  survey_submission_answer: {
    table: "One row per answered or skipped question of a finished survey.",
    fields: {
      id: "Answer id.",
      survey_submission_id: "The finished survey.",
      survey_question_id:
        "The question, in survey_question (its frontend_qid, such as 15003, is the id the survey uses).",
      answer_text:
        "The answer as text: free text, a number or the option's words. The email, name and postcode answers, and the phone number on the expert question (17004), are masked.",
      answer_option_id:
        "The chosen option of a single-choice question (multiple choice: survey_submission_answer_options).",
      normalized_value: "The answer on the scoring scale.",
      answered_at: "When the answer was given.",
      time_spent_seconds: "Seconds on the question.",
      revision_count: "How often the answer was changed.",
      was_skipped: "Passed without an answer.",
      created_date_time: "When the row was written.",
      updated_date_time: "Last change to the row.",
    },
  },
  survey_partial_save: {
    table:
      "A survey in progress, saved at every step: deleted when the survey is finished, and 30 days after its last save when it never is.",
    fields: {
      id: "Draft id.",
      session_id: "The survey session (the submission's session_id once finished).",
      answers:
        "The answers so far, by question id. The email, name and postcode answers, and the expert question's phone number (17004_other), are masked.",
      current_index: "The step reached, counted from 0.",
      started_at: "When the survey was started.",
      utm_tracker:
        "As on survey_submission: tags and test arms (the landing arm from 20 Sep 2026).",
      saved_at: "Last save: the draft is deleted 30 days after it.",
    },
  },
  survey_behavior_event: {
    table:
      "One row per question left: time on it, answered or not, and which way the person went. Written for everyone since 18 Sep 2026 (before, only with cookie consent); never deleted.",
    fields: {
      id: "Event id.",
      session_id: "The survey session.",
      q_id: "The question's id as the survey uses it (frontend_qid).",
      chapter: "The survey chapter.",
      question_index: "Position of the question in this run.",
      time_spent_ms: "Milliseconds on the question.",
      answered: "Answered before moving on.",
      direction: "forward, back, abandon (left the survey) or complete.",
      event_time: "When it happened, by the browser's clock.",
      created_at: "When we stored it.",
    },
  },
  funnel_event: {
    table:
      "Visits and the first survey steps, one row per browser, day and step. unique_visitor and survey_page_view are written by our server for everyone; the survey start and the intro's cards are sent by the browser after the cookie banner.",
    fields: {
      visitor_id:
        "A browser's id for one day: a new one every day, so a returning person counts once per day.",
      day: "The day, in Berlin time.",
      event_type: `unique_visitor, survey_page_view, survey_engine_mount (the survey opened), intro_slide_1 to intro_slide_4, and pay to start's prepaid_gate_viewed and prepaid_checkout_started (until it was retired on 27 Nov 2026); from ${TRACKING_DAY} also intro_view and consent_view (the intro and the consent shown), intro_back_1 to intro_back_4 and consent_back (went back from it) and intro_skip_1 to intro_skip_4 (Skip Intro on that slide); the short guide, in the intro's place (Survey 2.0's runs, and every run while survey_guide_all is on): guide_card_1 to guide_card_3 (shown), guide_back_2 and guide_back_3, and guide_skip_1 to guide_skip_3.`,
      first_seen: "First time that day.",
      utm_source:
        "The visit's utm_source tag: most ad clicks carry none, so it undercounts Google.",
      landing_variant:
        "The landing page test arm shown (recorded from 14 Jun 2026). pay_to_start marked the pay-first page's visits and its prepaid_* steps from 22 Oct 2026 until pay to start was retired on 27 Nov 2026, never a test arm.",
      offer:
        "Pay to start's offer, as the page the visit landed on: full or pre, from 24 Oct 2026 until pay to start was retired on 27 Nov 2026. Empty on every other row.",
      referrer_host:
        "The site a visit came from, by its name only (never the page address), on our server's visit rows from 10:57 Berlin on 4 Dec 2026 (that day only in part). Empty with no referrer, or from our own pages. It tells an untagged visit from an AI assistant, a search engine or a social site apart from Direct.",
      utm_medium: "The visit link's utm_medium tag (from 10:57 Berlin on 4 Dec 2026).",
      utm_campaign: "The visit link's utm_campaign tag (from 10:57 Berlin on 4 Dec 2026).",
      asn: "The visitor's network, by its AS number (as CloudFront reads it from the address, which is never kept), on our server's visit rows from the release that added it in December 2026. Empty where CloudFront named none. A cloud or hosting network points to scrapers, a home or mobile internet provider to people.",
      country:
        "The visitor's country as CloudFront reads it (two letters), on our server's visit rows from the same release as asn.",
    },
  },
  ai_robot_fetch: {
    table:
      "How often each AI tool's robot fetched each page, per day, from 10:57 Berlin on 4 Dec 2026 (that day only in part): which pages ChatGPT, Claude, Perplexity and the others read. No person is in it, and a robot is never a visit.",
    fields: {
      day: "The day, in Berlin time.",
      robot:
        "The robot, by the name it gives itself: GPTBot, OAI-SearchBot and ChatGPT-User (OpenAI), ClaudeBot, Claude-SearchBot and Claude-User (Anthropic), PerplexityBot and Perplexity-User, and the others.",
      path: "The page it fetched. A report link, or another page that names one reader, counts under its prefix only (/report/*); anything odd is (other).",
      fetches: "How many times that robot fetched that page that day.",
    },
  },
  prepaid_report_access: {
    table:
      "Pay to start (retired 27 Nov 2026): payments made before the survey, one row per checkout on the pay-first page (/sexual-archetype, checkouts from 22 Oct to 12 Nov 2026; nine older rows are June's EUR 9.99 test). A row was paid when Stripe confirmed it, claimed by the survey its buyer finished, and became a payment row then.",
    fields: {
      offer: "What was sold: full (the survey and the full report). Empty on June's rows.",
      status:
        "pending (checkout opened), succeeded (paid), expired (left unpaid), refunded (refunded or disputed: it no longer unlocks).",
      amount_cents: "What was paid, in cents, after any promotion code.",
      list_price_cents: "The price the page showed, in cents: the price test's arm.",
      customer_email: "The email Stripe took at checkout.",
      is_test: "A team member's payment (an @loveiq.org email): left out of the numbers.",
      consumed_submission_id: "The survey that used it; empty until the buyer finishes one.",
      payment_id: "The payment row written when the survey claimed it.",
      paid_at: "When Stripe confirmed the payment.",
      consumed_at: "When the survey claimed it.",
      utm_tracker: "The visit's attribution when the checkout started.",
      landing_variant: "sexual-archetype: the page it was bought on.",
    },
  },
  analytics_event: {
    table:
      "What readers do in their report, written by our server: opens, the intro wizard, prices and the paywall, checkout, scrolling, shares and chapter feedback. Not consent-gated since 18 Sep 2026.",
    fields: {
      id: "Event id.",
      event_time: "When it happened.",
      event_type:
        "What happened, such as report_viewed, wizard_slide_advanced, price_shown, paywall_initiated, begin_checkout, scroll_depth_50.",
      session_id: "The report visit, in report_session.",
      user_id: "The reader.",
      entity_type: "What the event is about.",
      entity_id: "Its id.",
      personal_report_id: "The report.",
      survey_submission_id: "The reader's finished survey.",
      duration_ms: "Time spent, for events that measure one.",
      metadata: "Details: the chapter, the slide, the price, the landing arm.",
    },
  },
  payment: {
    table:
      'One row per report payment: a Stripe checkout, or a €0 unlock made without one. A sale is succeeded, not a test, and over €0. A €0 row is not a sale: mostly the day-1 gift (E07), else a reader who chose €0 on the pre-unlock page, a checkout with a 100% code, or the free full report the "Why didn\'t you unlock?" email gave (Oct–Nov 2026).',
    fields: {
      id: "Payment id.",
      user_id: "The buyer.",
      personal_report_id: "The report it unlocks.",
      stripe_payment_intent_id: "Stripe's payment id.",
      stripe_charge_id: "Stripe's charge id.",
      stripe_customer_id: "Stripe's customer id.",
      stripe_payment_method_id: "Stripe's payment method id.",
      amount: "Amount charged, in euros.",
      currency: "Always EUR.",
      status: "succeeded (paid) or canceled (checkout not completed).",
      payment_method_type:
        "How the buyer paid, as Stripe names it: card, link (Stripe Link), amazon_pay or klarna. Empty on a €0 unlock and on most checkouts left unpaid.",
      card_brand: "Visa, Mastercard and so on.",
      description: "Stripe's description of the charge.",
      refund_amount: "Amount refunded.",
      refund_reason: "Why it was refunded.",
      refunded_at: "When it was refunded.",
      metadata: "Plan, price arm, promo code and its email, device, landing arm.",
      failure_code: "Stripe's code when a payment failed.",
      failure_message: "The bank's reason.",
      user_agent: "The buyer's browser.",
      payment_date_time: "When it was paid.",
      created_date_time: "When checkout started.",
      updated_date_time: "Last change to the row.",
      pricing_quote_id: "The price the buyer saw, in report_price_quote.",
    },
  },
  report_price_quote: {
    table:
      "The price each reader was quoted, per plan, and the multipliers that produced it. Prices are per visitor, so this is what we charge.",
    fields: {
      id: "Quote id.",
      personal_report_id: "The report.",
      survey_submission_id: "The reader's finished survey.",
      user_id: "The reader.",
      plan: "full_report or all_reports; essentials and core are retired plans.",
      currency: "Always EUR.",
      experiment_group:
        "The price list the quote is on: A3 for nearly every quote made since 28 Oct 2026 (two B3 on 9 Nov). Pricing 3.0 (test #5, 8–27 Oct 2026, no winner) split A3 and B3; A and B are the earlier lists. A re-sync moved unpaid quotes to the new lists, so the list a quote was first shown is in report_price_quote_arm_history.",
      base_price: "The list price before multipliers.",
      country_tier: "tier_1 to tier_5, or default.",
      country_multiplier: "Multiplier for the country tier.",
      device_type: "iOS, Android or Desktop.",
      device_multiplier: "Multiplier for the device.",
      traffic_source: "direct, google, other, newsletter or instagram.",
      traffic_multiplier: "Multiplier for the traffic source.",
      engagement_score: "How engaged the reader was, as pricing scores it.",
      initial_price: "The price first shown.",
      current_price: "The price shown now, after any discount steps.",
      discount_step: "Discount steps taken.",
      view_count: "How often the price was viewed.",
      checkout_started_at: "When checkout was opened.",
      purchased_at: "When the quote became a sale.",
      metadata:
        "Details kept with the quote, such as its report token (masked). Quotes made until 29 Oct 2026 also hold the reminder emails sent and their promotion codes, and those until 8 Oct 2026 the price tests' assignments.",
      msrp: "The struck-through price.",
      forced_paywall_arm: "Arm of the retired forced-paywall test.",
      created_date_time: "When the price was first quoted.",
    },
  },
  report_section_feedback: {
    table:
      "A reader's thumbs up or down on a report chapter, with a reason and an optional comment.",
    fields: {
      id: "Feedback id.",
      session_id: "The report visit.",
      section_id: "The chapter.",
      feedback: "up or down.",
      comment:
        "The comment as typed. Free text, shown as typed in the raw data explorer and the team copy, so it can hold a name or other personal details.",
      issue: "The reason given with a down vote: inaccurate, incomplete or other.",
      created_at: "When it was given.",
      updated_at: "Last change.",
      survey_submission_id: "The reader's finished survey.",
      user_id: "The reader.",
      personal_report_id: "The report.",
    },
  },
  personal_report: {
    table:
      "One report per finished survey: its link, whether it was bought, and the archetypes it unlocks.",
    fields: {
      id: "Report id.",
      report_id: "The report template.",
      survey_submission_id: "The finished survey.",
      url: "The reader's private link.",
      status: "Always generated.",
      payment_status: "succeeded, canceled, or empty when no checkout was started.",
      payment_id: "The payment.",
      price: "Price at checkout.",
      unlocked_archetypes: "Archetypes unlocked, by a purchase or a gift.",
      created_date_time: "When the report was made.",
    },
  },
  report_session: {
    table:
      "One row per report visit. The end is recorded from 18 Sep 2026, for about half the visits.",
    fields: {
      id: "Visit id.",
      personal_report_id: "The report.",
      user_id: "The reader.",
      started_at: "When the report was opened.",
      ended_at: "When it was left, if recorded.",
      utm_tracker: "Tags of the visit: email links carry utm_campaign.",
      user_agent: "The reader's browser.",
    },
  },
  app_user: {
    table: "One row per person who finished a survey.",
    fields: {
      id: "Person id.",
      email: "Email address.",
      user_profile_id: "Demographics, in user_profile.",
      created_date_time: "When the person was first stored.",
      auth_user_id: "Unused (always empty).",
      processing_restricted_at:
        "Set when the person asked us to restrict processing (GDPR Art. 18).",
    },
  },
  user_profile: {
    table: "Demographics from the survey: gender, orientation, relationship, country.",
    fields: {
      gender: "Gender.",
      sexual_orientation: "Sexual orientation.",
      relationship_status: "Relationship status.",
      location_primary: "Country.",
      birthday: "Unused (always empty): age is the answer to question 15003.",
      password_hash: "Unused (always empty).",
    },
  },
  marketing_spend: {
    table:
      "Ad spend entered by hand, per day and channel. Empty: spend comes from Google Ads through Google Analytics.",
    fields: {},
  },
  // Checked against the view's definition (migration 20260329225514, the same live) and its
  // rows on 21 Oct 2026.
  admin_submission_facts: {
    table:
      "One row per finished survey (survey_submission) with its score, the person's profile and whether it has a report and a succeeded payment (€0 unlocks included): a copy the database rebuilds every 5 minutes, so its last few minutes can be missing. The team's own and test surveys are in it (the dashboards leave staff out).",
    fields: {
      submission_id: "The finished survey (survey_submission's id).",
      session_id: "The survey session.",
      user_id: "The person, in app_user.",
      email:
        "The person's email address, from app_user: a code in the raw data explorer unless unlocked.",
      status: "Always completed.",
      duration_ms: "Time from start to submit, in milliseconds.",
      created_date_time:
        "When the finished survey reached us: the submission time every count uses.",
      archetype: "The main archetype of the V4 scoring (scoring_result); empty when not scored.",
      v5_archetype: "The main archetype of the V5 scoring (scoring_result).",
      gender: "Gender, as answered in the survey (user_profile).",
      sexual_orientation: "Sexual orientation, as answered (user_profile).",
      relationship_status: "Relationship status, as answered (user_profile).",
      country: "Country, as answered, in English (user_profile).",
      utm_source:
        "The visit's utm_source tag, read from the submission's utm_tracker (its whole text when that is not JSON). Most ad clicks carry none, and our automated checks write their own (prod-e2e-check).",
      utm_medium: "The visit's utm_medium tag, read from utm_tracker.",
      has_report: "A report was made for it (personal_report).",
      has_payment:
        "Its report has a succeeded payment: tests and €0 unlocks (the day-1 gift, a €0 choice, a 100% code) included, so not the count of sales (payment is).",
      was_resumed:
        "A saved draft of the same survey session (survey_partial_save) still existed at the last rebuild. Not a resumed survey: nearly every such draft was saved again about half a minute after the survey was sent, and drafts are deleted 30 days after their last save, so older rows read false.",
    },
  },
  // Checked against the code and the data on 12 Dec 2026: the email service is Amazon SES
  // since 5 Dec 2026 (Resend before), and the tables below had no description, or one that
  // spoke of a retired feature as running.
  email_message_event: {
    table:
      "Each email's sending, delivery, opens, clicks, bounce and spam complaint, kept per reader: the first of each kind per email, from the email service's events (Resend's until 5 Dec 2026, Amazon SES's since), by the stage, submission and version the send tagged it with. Ids and a time only, never the address, IP, user agent or the link clicked.",
    fields: {
      resend_id:
        "The email service's id for the email: Resend's until 5 Dec 2026, Amazon SES's since (the field keeps its old name).",
      first_at: "When it happened, by the email service's clock, for the first one received.",
    },
  },
  email_experiment_event: {
    table:
      "Daily counts per email test and version: how many were sent, delivered, opened, clicked and so on, from the email service's events (Resend's until 5 Dec 2026, Amazon SES's since). Counts only, no reader in it. Berlin days.",
    fields: {},
  },
  resend_webhook_event: {
    table:
      "Every event the email service sent us, kept once each so a repeat is recognised and ignored: Resend's from 14 Sep 2026, Amazon SES's since 5 Dec 2026 (the table keeps its old name).",
    fields: {
      svix_id:
        "The event's own id, by which a repeat is recognised: Resend's (Svix) id, or since 5 Dec 2026 Amazon SES's notification id.",
      event_type:
        "What happened, in Resend's names, which SES's events are written in too: email.sent, email.delivered, email.opened, email.clicked, email.bounced…",
      received_at: "When it reached us.",
    },
  },
  unlock_feedback: {
    table:
      'The "Why didn\'t you unlock?" email and its answers: one row per reader picked for it. The email is off since 22 Oct 2026 (its last sends were on 3 Nov 2026), so nothing is added. An answer counts only once /why loaded in a browser.',
    fields: {
      subject_arm:
        "Which subject line the email had (A to D, an equal split): test #8, 27 Oct – 23 Nov 2026, ended with no winner.",
      sent_at:
        "When the email service accepted the email; empty if the send failed. The sends of 22 Oct to 3 Nov 2026 (the tranches of 27 Oct and 3 Nov among them) went through Resend; any since 5 Dec 2026 goes through Amazon SES.",
    },
  },
  reader_return: {
    fields: {
      via: "The email that brought them: its link's utm_campaign or the email's stage tag; email = one of our links naming none; null = no email.",
    },
  },
  digest_recommendation_history: {
    table:
      'The weekly Slack digest\'s recommendations, for its "Revisited from last week" section. Empty and not in use: the Slack number digests stopped on 29 Nov 2026 (the numbers are in AP).',
    fields: {},
  },
  booking_event: {
    table:
      "Retired with the 20-minute call invite and its Calendly bookings: all 234 rows are invites the 78-hour reminder email sent from 2 to 15 Jun 2026. No booking was ever recorded, and nothing writes it now.",
    fields: {},
  },
  answer_option: {
    table:
      "The answer options of the survey's choice questions: their words, the value each scores as and their order. Changed with the survey, not as people answer.",
    fields: {},
  },
  scoring_result: {
    table:
      "The score of each finished survey, by both scoring engines: the main archetype and the share of each (V4, and V5 in the v5_ fields), with their raw scores and diagnostics.",
    fields: {},
  },
  survey: { table: "The assessments: one today, the LoveIQ Survey (id 1).", fields: {} },
  survey_question: {
    table:
      "The survey's questions: their words, type (single, multiple, scale or open), place and frontend_qid, the id the survey and its answers use (such as 15003). A question taken out stays, marked retired.",
    fields: {},
  },
  survey_question_mapping: {
    table: "Which questions belong to which assessment: every question to the LoveIQ Survey.",
    fields: {},
  },
  survey_submission_answer_options: {
    table:
      "The options picked on a multiple-choice question: one row per option, for its answer in survey_submission_answer.",
    fields: {},
  },
  report_access_token: {
    table:
      "The key in each reader's private report link (rpt_…): it opens the report without signing in, so it is masked.",
    fields: {},
  },
  report_share: {
    table:
      "A report its reader shared with someone by email: the link's key, the address and the message (all masked), the plan the report had then and how often the share was opened.",
    fields: {},
  },
  payment_item: {
    table:
      "What each Stripe payment bought: one row per payment, the plan (report_plan) with its name and price.",
    fields: {},
  },
  payment_webhook_event: {
    table:
      "Every message Stripe's webhook sent us (so far checkouts completed or left to expire), kept once each so a repeat is ignored, with whether it was processed. The message itself is masked: it repeats the buyer's name, email and card.",
    fields: {},
  },
  ap_team_user: {
    table:
      "The team's own accounts, which every AP figure leaves out: an @loveiq.org address, or an account that paid with the team's 100% test code. The database works it out; nobody writes it.",
    fields: {},
  },
  email_suppression: {
    table:
      "Addresses we no longer email, one row each, with why: unsubscribed (by the footer link, or with one click in the mail app), a hard bounce or a spam complaint.",
    fields: {},
  },
  invite_event: {
    table:
      "A reader inviting someone to take the survey, from the page after the survey or from their report: how they shared it (email, a copied link, WhatsApp, Facebook…), the inviter's address and, for an email invite, the friend's (both masked).",
    fields: {},
  },
  waitlist_mapping: {
    table:
      "Which sign-ups of the old waitlist later took the survey (waitlist_user to app_user). The waitlist is retired.",
    fields: {},
  },
  admin_ap_saved_filter: {
    table:
      "The filters and raw data views people saved in AP: who saved each and whether the team can see it.",
    fields: {},
  },
  admin_audit_log: {
    table:
      "The admin actions we keep a record of: sign-ins, deleted or recovered surveys, exports, unlocked personal fields in the raw data explorer and switch changes, by whom and when.",
    fields: {},
  },
  admin_experiment: {
    table:
      "The test registry: each A/B test by number (#3 to #14 and #1015), with its hypothesis, status (active, paused or completed), start and decision dates and outcome.",
    fields: {},
  },
  admin_experiment_metric: {
    table: "The metrics each test is judged on, by key: one primary metric per test today.",
    fields: {},
  },
  admin_field_note: {
    table:
      "The team's own descriptions in this catalog: one row per field, or per table (its field left empty), that someone edited here.",
    fields: {},
  },
  admin_users: {
    table: "Who may sign in to the admin pages, AP-Analytics included, by email and role.",
    fields: {},
  },
  libido_blueprint_response: {
    table:
      "One row per finished Libido Blueprint test: the answers, how we scored them and the report's AI texts. A test left before the end isn't here (libido_blueprint_step counts how far people get). Whose row it is stands in libido_blueprint_contact, under the same response_id.",
    fields: {
      id: "The test: response_id in the other Libido Blueprint tables.",
      created_at: "When the finished test reached us.",
      spec_version: "The version of the questions and rules (Sanjin's Survey Spec).",
      consent_version: "The version of the consent screen the person agreed to.",
      answers:
        "Every answer, by question id: a number is the point picked on its scale, a word the option. INT: gender (G), age (A), in a relationship (S), for how long (R), a regular partner (P). A1 to A3: what turns desire on (their own mind, who the partner is, something new). B1 to B3: what turns it off (pressure in the head, being out of sync, needing to feel safe). C.1 to C.13: how strong it is. A, B and C are licensed questionnaires, so their wording is never shown here. D.1: how much their level bothers them. C1, C2: too low, right or too high, and since when. DS1, DS2: how desire starts. C6: what affects it now. C7: body worries. G1 to G3: guilt, shame and growing up. PHQ-2, GAD-2, PSS: mood, worry and stress. R1 to R6: the relationship. AI.1, AI.2: typed, with Mira's question (.M_question) and the answer to it (.M). END: the closing questions.",
      result:
        "How we scored the answers, against people of the same gender and age. acc, brk: how easily desire is switched on and held back. sources: A1 to B3, each with its score. lines: how strong desire is with a partner (P), for others (O) and alone (S). topOn and topOff: the strongest on each side. mix, rarity: how common that mix is. desireStyle: how desire starts. context: mood, worry, stress and what else weighs on it.",
      utm_medium: "The same link's utm_medium tag.",
      utm_campaign: "The same link's utm_campaign tag.",
    },
  },
  libido_blueprint_contact: {
    table:
      "Who took the test, one row each, kept apart from the answers. To find someone's answers, take the response_id beside their email: it's the id in libido_blueprint_response.",
    fields: {
      response_id: "The test, in libido_blueprint_response.",
      created_at: "When the finished test reached us.",
      email: "The address the report belongs to.",
      name: "The name the person gave. It's optional.",
      country: "No longer asked: empty on newer rows.",
      newsletter_optin:
        "Said yes to our free hints and insights on the last screen. Our follow-up emails about the report go to every reader, whatever this says.",
      optin_terms_version: "The version of the words that yes was given under.",
    },
  },
  libido_blueprint_request: {
    fields: {
      response_id: "The test whose report the request came from, in libido_blueprint_response.",
      kind: "retake_reminder (a reminder to take the test again), therapist (help finding one), stress_guide or novelty_guide (a note when that guide is ready), or held_back (their answer to our last email).",
      created_at: "When it was first asked for.",
      updated_at: "Last change to the row.",
      cancelled_at: "When the person turned it off. Empty while it's on.",
      answer: "held_back only: what kept them from buying the full report, by the email's answer.",
    },
  },
  libido_blueprint_step: {
    fields: {
      event_type:
        "libido_view (the start page), libido_start (pressed I agree), libido_part_1 to libido_part_5, libido_closing and libido_details (the parts of the test), then libido_report, libido_paywall and libido_prices (a report not paid for yet).",
      first_seen: "First time that day.",
      utm_source: "The visit link's utm_source tag.",
      utm_medium: "The visit link's utm_medium tag.",
      utm_campaign: "The visit link's utm_campaign tag.",
    },
  },
  libido_blueprint_payment: {
    fields: {
      id: "Payment id.",
      response_id: "The test whose report it opens, in libido_blueprint_response.",
      created_at: "When checkout started.",
      stripe_session_id: "Stripe's checkout id.",
      currency: "Always EUR.",
      status: "pending, paid, expired (left unpaid), failed or refunded.",
      paid_at: "When it was paid.",
    },
  },
};
