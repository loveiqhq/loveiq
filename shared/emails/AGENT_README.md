# shared/emails

Cross-feature email helpers:

- `ab-variant.ts` — deterministic A/B variant picker for email templates.
- `shared.ts` — common HTML shell + footer used by all transactional templates.
- `suppression.ts` — unsubscribe / suppression-list check.
- `unsubscribe-token.ts` — HMAC-signed one-click unsubscribe token issuer.
- `site-url.ts` — canonical site-URL resolver for links in emails.
- `mailer.ts` — the one mailer (Resend, or Amazon SES with `EMAIL_PROVIDER=ses`). Every send's tags
  start with `{ name: "template", value }`, which email it is (snake_case; the stage where it has
  one), and the type refuses a send without it.
- `events.ts` — what an email event does, from `/api/resend/webhook` or `/api/ses/webhook`
  (`sns.ts` maps SES's): suppression, the replay guard (`resend_webhook_event`, keeping each
  event's message id and template), A/B tallies, each email's own events, Mira nudges, ops alerts.

Feature-specific templates live in `features/<name>/server/emails/` (survey, report, admin); invite templates live in `features/invite/emails/`.
