"use client";

import type { LibidoBlueprintPayload } from "@features/admin/server/ap/libido-blueprint";
import { useAdminFetch } from "@features/admin/ui/hooks/useAdminFetch";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";

import ApFilterBar from "./ApFilterBar";
import { bucketTitles } from "./hover";
import {
  Busy,
  Card,
  DataTable,
  Failed,
  KpiTileV2,
  Loading,
  PageHeader,
  RangeLine,
  SectionHead,
  TileGrid,
} from "./kit";
import { useApFilters } from "./useApFilters";

type Data = LibidoBlueprintPayload;

const NOTE = "m-0 max-w-[72ch] text-pretty text-xs leading-relaxed text-ap-muted";

/** Reports › Libido Blueprint: the survey and its paid report, from their own tables. */
export default function ApLibidoBlueprint() {
  const { params } = useApFilters();
  const { data, loading, error, refetch } = useAdminFetch<Data>(
    "/api/admin/ap/libido-blueprint",
    params
  );
  return (
    <>
      <PageHeader
        crumbs={["Reports", "Libido Blueprint"]}
        title="Libido Blueprint"
        description="The survey and its paid report: how many open it, start it and finish it, open a checkout and pay, at what price, and what they ask for on the report's last pages. Counts only, never an email, a name or a survey answer."
      />
      <ApFilterBar
        fixed={["assessment", "funnel", "source", "device", "tier", "visitor"]}
        fixedNote="The Libido Blueprint is a product of its own, so only the period applies: its tables carry no funnel, source, device, tier or visitor."
      />
      {loading && !data && <Loading label="the Libido Blueprint page" />}
      {error && <Failed message={error} onRetry={refetch} />}
      {data && (
        <Busy busy={loading}>
          <RangeLine
            data={data}
            // Staging reads its own database: never call that production's (DATA-8).
            sources={`${isProductionSite() ? "Production database" : "This deployment’s database"} (the Libido Blueprint’s own tables and the cookie banner’s)`}
            trend={data.tiles[0]?.trend}
          />
          {data.missing ? (
            <p className="m-0 text-sm text-ap-muted">{data.missing}</p>
          ) : (
            <>
              <TileGrid min={170}>
                {data.tiles.map((t) => (
                  <KpiTileV2
                    key={t.key}
                    tile={t}
                    titles={bucketTitles(data.range.from, data.range.to)}
                    info={{ k: `libido.${t.key}` }}
                  />
                ))}
              </TileGrid>
              <Card id="reach" labelledBy="h-reach">
                <SectionHead
                  id="h-reach"
                  title="How far people get"
                  info="libido.reach"
                  description="Every step from the start page to the full report, and how many people got there."
                />
                <DataTable table={data.reach} />
              </Card>
              <Card id="sources" labelledBy="h-sources">
                <SectionHead
                  id="h-sources"
                  title="Where visits come from"
                  info="libido.sources"
                  description="The ad, email or site behind each visit, how many of those visits finished the survey, and what their readers paid."
                />
                <DataTable table={data.sources} />
              </Card>
              <Card id="prices" labelledBy="h-prices">
                <SectionHead
                  id="h-prices"
                  title="Price picks"
                  info="libido.prices"
                  description="Each price on the sheet: the checkouts started at it, and the payments made at it with their revenue."
                />
                <DataTable table={data.prices} />
              </Card>
              <Card id="requests" labelledBy="h-requests">
                <SectionHead
                  id="h-requests"
                  title="Requests from the report"
                  info="libido.requests"
                  description="What readers of the range's finished surveys asked for on the report's last pages, still on."
                />
                <DataTable table={data.requests} />
              </Card>
              <Card id="heldback" labelledBy="h-heldback">
                <SectionHead
                  id="h-heldback"
                  title="What held readers back"
                  info="libido.heldback"
                  description="What readers of the range's finished surveys answered to our last email, “What held you back?”, sent a week after the survey while the report is locked."
                />
                <DataTable table={data.heldBack} />
              </Card>
              <Card id="cookies" labelledBy="h-cookies">
                <SectionHead
                  id="h-cookies"
                  title="Cookie banner"
                  info="libido.cookies"
                  description="What visitors to appliedpsychometrics.org answer to its cookie banner, on the test's pages and the site's others. Without a yes only PostHog runs there, from the test's 'I agree' on."
                />
                <DataTable table={data.cookies} />
              </Card>
            </>
          )}
          <p className={NOTE}>
            The team&rsquo;s own runs are left out: a details email of ours (ADMIN_TEST_EMAIL_REGEX,
            @loveiq.org by default) or a payment made with one. Visits, starts, the steps after them
            and the cookie answers name nobody, so the team&rsquo;s are in them. What a reader does
            after their survey counts over the surveys finished in the range; a checkout counts on
            the day it started and a payment on the day it was paid.
          </p>
        </Busy>
      )}
    </>
  );
}
