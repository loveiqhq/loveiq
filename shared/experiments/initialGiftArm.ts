/**
 * E07's arm on a report (`personal_report.initial_gift_arm`, written by
 * app/api/cron/initial-unlock-gift). From 28 Oct to 7 Dec 2026, 8 in 10 of the readers the
 * EUR 1.99 page stopped were gifted and 2 in 10 held out (registry #9, salt
 * initial_gift_2026_10). The test ended with the gift for everyone, so new rows are `gift` and
 * `holdout` lives on in the rows drawn before.
 */
export type InitialGiftArm = "gift" | "holdout";
