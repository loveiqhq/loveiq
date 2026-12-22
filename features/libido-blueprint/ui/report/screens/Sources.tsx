import type { FC } from "react";

import { s, type ScreenProps } from "../types";

/** One group of the list: its label ("Story 7 · What turns you on", "How we measured") and sources. */
export interface SourceGroup {
  group: string;
  entries: string[];
}

/** The list of studies and books, group by group, each source as the Evidence sheet writes it. */
export const SourceList: FC<{ groups: SourceGroup[] }> = ({ groups }) =>
  groups.map(({ group, entries }) => (
    <section key={group} className="flex flex-col gap-2 border-b border-[#e9e6ee] pb-4">
      <h2 className="font-sans text-[11px] font-bold uppercase leading-[14px] tracking-[0.8px] text-[#5f6675]">
        {group}
      </h2>
      {/* role="list": Safari drops a list's role once its bullets are styled away. */}
      <ul role="list" className="flex flex-col gap-2">
        {entries.map((entry, i) => (
          <li key={i} className="text-[13px] leading-[1.5] text-[#3f3a4d]">
            {entry}
          </li>
        ))}
      </ul>
    </section>
  ));

/**
 * Story 16 (board Report-Mia-16): the research behind the report, story by story (the payload's
 * `sources`, logic/sources.ts), then the reminder that these are other researchers' findings.
 */
const Sources: FC<ScreenProps> = ({ payload }) => (
  <div className="flex flex-col gap-[22px] pb-2">
    <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
      {s(payload, "C16-HEAD")}
    </h1>
    <p className="text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]">
      {s(payload, "C16-INTRO")}
    </p>
    <SourceList groups={payload.sources} />
    <p className="text-[12.5px] leading-[19px] text-[#6b6678] [text-wrap:pretty]">
      {s(payload, "C16-FOOTER")}
    </p>
  </div>
);

export default Sources;
