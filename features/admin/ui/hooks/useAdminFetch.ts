"use client";

import { useState, useEffect, useCallback, useMemo } from "react";

interface UseAdminFetchResult<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

/**
 * Where a signed-out admin page goes: the sign-in page, saying so when the session went idle, and
 * back to this page after, to its #section too (the sign-in page carries it on). Null off the
 * admin.
 */
export function signInUrl(
  error: string | undefined,
  here: { pathname: string; search: string; hash?: string }
): string | null {
  if (!here.pathname.startsWith("/admin")) return null;
  const idle = /idle/i.test(error ?? "");
  const next = encodeURIComponent(`${here.pathname}${here.search}`);
  return `/admin/login?${idle ? "error=idle_timeout&" : ""}next=${next}${here.hash ?? ""}`;
}

export function useAdminFetch<T>(
  url: string,
  params?: Record<string, string>,
  enabled = true
): UseAdminFetchResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [requestKey, setRequestKey] = useState(0);

  const serializedParams = useMemo(() => (params ? JSON.stringify(params) : ""), [params]);

  const refetch = useCallback(() => {
    setLoading(true);
    setRequestKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading must be set synchronously before async fetch
    setLoading(true);

    const queryString = serializedParams
      ? "?" + new URLSearchParams(JSON.parse(serializedParams) as Record<string, string>).toString()
      : "";

    fetch(`${url}${queryString}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          // Signed out (30 minutes idle, or the session ended): the sign-in page says why and comes
          // back here, instead of an error that "Try again" can only repeat.
          const signIn =
            res.status === 401
              ? signInUrl((body as { error?: string } | null)?.error, window.location)
              : null;
          // A full load, so the proxy sees the request afresh and the sign-in page draws itself.
          if (signIn) window.location.assign(signIn);
          throw new Error(
            (body as { error?: string } | null)?.error || `Request failed: ${res.status}`
          );
        }
        return res.json();
      })
      .then((json) => {
        if (!cancelled) {
          setData(json);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setData(null);
          setError(err instanceof Error ? err.message : "Unknown error");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url, serializedParams, requestKey, enabled]);

  return { data, loading, error, refetch };
}
