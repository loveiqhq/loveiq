/**
 * The full report's list price on arm A3, the price the EUR 10 initial credit comes off. Every
 * reader who meets the price page or holds the Core Archetype is quoted on A3
 * (`pinsListPrice` in reportPricing.ts), so they see EUR 29.99, or EUR 19.99 with the credit
 * (`applyInitialCredit`). Its own module, free of server imports, so an email can state it.
 */
export const FULL_REPORT_LIST_CENTS = 2999;
