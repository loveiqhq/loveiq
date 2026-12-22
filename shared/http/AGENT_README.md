# shared/http

CSRF (`csrf.ts` server, `csrf-client.ts` client), rate limiting (`ratelimit.ts` Redis via `@upstash/redis` + memory fallback), fetch wrappers (`fetch-with-timeout.ts`), circuit breaker (`circuit-breaker.ts`), after-response scheduler (`after-response.ts`), the reCAPTCHA check (`recaptcha.ts`: the contact form and novutalent.com's brief). Used by every API route.
