"use client";

import { createContext, useContext, type ReactNode } from "react";

import { useAdminFetch } from "@features/admin/ui/hooks/useAdminFetch";

/** Who is signed in and how fresh the sources are (/api/admin/ap/status), read once per page. */
export interface ApStatus {
  email: string;
  role: string;
  production: { ok: boolean };
  ga4: { lastDay: string | null };
  posthog: { ok: boolean; lastEvent: string | null };
  /**
   * The PostHog visits of the team's own finished surveys (the info cards' :team_visits); null
   * when they couldn't be read.
   */
  teamVisits?: string[] | null;
  /**
   * "AP may be out of date: …" when the registry or a switch no longer matches what AP's pages
   * assume (server/ap/state-check.ts); null while they match or can't be read.
   */
  stale?: string | null;
}

const Ctx = createContext<{ status: ApStatus | null; error: string | null }>({
  status: null,
  error: null,
});

/** Every page's status, and above each page the one amber line when AP may be out of date. */
export function ApStatusProvider({ children }: { children: ReactNode }) {
  const { data, error } = useAdminFetch<ApStatus>("/api/admin/ap/status");
  return (
    <Ctx.Provider value={{ status: data, error }}>
      {data?.stale && (
        <p
          role="status"
          className="m-0 flex items-start gap-2 border-b border-[#ecd48f] bg-[#fff8e6] px-4 py-2.5 font-sans text-[13px] leading-snug text-ap-ink sm:px-[clamp(16px,3vw,40px)]"
        >
          <span
            aria-hidden="true"
            className="mt-[5px] h-2 w-2 shrink-0 rounded-full bg-[#d99a00]"
          />
          <span>{data.stale}</span>
        </p>
      )}
      {children}
    </Ctx.Provider>
  );
}

export function useApStatus() {
  return useContext(Ctx);
}

const RANK: Record<string, number> = { viewer: 0, editor: 1, admin: 2 };

/**
 * What the signed-in admin may do, so a page offers only that. Unknown until the status
 * arrives: the buttons wait rather than offer what the server would refuse.
 */
export function useApRole() {
  const { status } = useContext(Ctx);
  const rank = status ? (RANK[status.role] ?? -1) : -1;
  return { canEdit: rank >= RANK.editor!, isAdmin: rank >= RANK.admin! };
}
