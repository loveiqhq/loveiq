/**
 * Where the server reaches Supabase's data API (PostgREST, `/rest/v1`) and its Auth
 * service (`/auth/v1`).
 *
 * Supabase's own hosting serves both from `SUPABASE_URL`, and each falls back to it, so
 * nothing changes while `SUPABASE_REST_URL` and `SUPABASE_AUTH_URL` are unset. They exist
 * for a host that splits the two. Same shape as `SUPABASE_URL`: an origin, to which the
 * caller appends `/rest/v1/…` or `/auth/v1/…`. An empty value counts as unset, and a
 * trailing slash on an override is dropped so the path is never `//rest/v1`.
 * `SUPABASE_URL` itself is returned untouched, so nothing changes while both are unset.
 *
 * Server-only. The browser and the auth SDK read `NEXT_PUBLIC_SUPABASE_URL`, which this
 * does not touch.
 */
const override = (value: string | undefined) => value?.trim().replace(/\/+$/, "") || undefined;

export function supabaseRestUrl(): string | undefined {
  return override(process.env.SUPABASE_REST_URL) || process.env.SUPABASE_URL;
}

export function supabaseAuthUrl(): string | undefined {
  return override(process.env.SUPABASE_AUTH_URL) || process.env.SUPABASE_URL;
}

/**
 * The issuer Auth writes into its tokens (`iss`), which Jarvis checks and names to Claude as its
 * authorization server: a PUBLIC address ending `/auth/v1`. `SUPABASE_AUTH_ISSUER` sets it when the
 * server reaches Auth on an internal address no client can use (on AWS, `http://gateway:8000`);
 * unset, it is `supabaseAuthUrl()` + `/auth/v1`, as before.
 */
export function supabaseAuthIssuer(): string | undefined {
  const explicit = override(process.env.SUPABASE_AUTH_ISSUER);
  if (explicit) return explicit;
  const base = supabaseAuthUrl()?.replace(/\/+$/, "");
  return base ? `${base}/auth/v1` : undefined;
}
