import type { LOCKED } from "@features/guides/content/body-confidence";
import { GuideRoot } from "./GuideRoot";
import { H2_BASE } from "./styles";

/**
 * What the guide's address shows while the paywall's switch is on and buying it isn't built yet:
 * its name and one line, and none of the guide (features/guides/server/access.ts).
 */
export function GuideLocked({ copy }: { copy: typeof LOCKED }) {
  return (
    <GuideRoot>
      <main id="main-content" className="wrap py-[80px] flex flex-col gap-[16px]">
        <h1 className={`${H2_BASE} text-[44px]`}>{copy.title}</h1>
        <p className="m-0 text-[16px] leading-[1.75] text-ap-body">{copy.text}</p>
      </main>
    </GuideRoot>
  );
}
