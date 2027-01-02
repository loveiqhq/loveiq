import type { Metadata } from "next";
import { notFound } from "next/navigation";
import AskPage from "@features/ask/ui/AskPage";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";

export const metadata: Metadata = {
  title: "Ask LoveIQ | Design preview",
  robots: { index: false, follow: false },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** A design preview with example numbers (features/ask): staging and laptops only. */
export default async function Page({ searchParams }: Props) {
  if (isProductionSite()) notFound();
  const { q, for: who } = await searchParams;
  return (
    <AskPage
      q={typeof q === "string" ? q : undefined}
      who={typeof who === "string" ? who : undefined}
    />
  );
}
