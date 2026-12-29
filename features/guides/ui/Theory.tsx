import type { ReactNode } from "react";
import type { THEORY } from "@features/guides/content/body-confidence";
import type { Shift } from "@features/guides/content/body-confidence-lists";
import { RichText } from "./RichText";
import { TheoryParts } from "./TheoryParts";
import { CARD_SHADOW, GRAD_TEXT, H2, H2_LINE } from "./styles";

export const H3 = "m-0 font-serif font-medium text-[28px] leading-[1.25] text-ap-ink text-balance";
export const BODY = "m-0 text-[16px] leading-[1.75] text-ap-body";

export const ICON = {
  className: "flex-none",
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "#795fc8",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** Part 1's four sources of the outside view. */
const SOURCE_ICONS: Record<(typeof THEORY)["one"]["sources"][number]["icon"], ReactNode> = {
  screen: (
    <svg {...ICON}>
      <rect x="2" y="7" width="20" height="14" rx="2" />
      <path d="m17 2-5 5-5-5" />
    </svg>
  ),
  phone: (
    <svg {...ICON}>
      <rect x="6" y="2" width="12" height="20" rx="2.5" />
      <path d="M11 18h2" />
    </svg>
  ),
  bubble: (
    <svg {...ICON}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  users: (
    <svg {...ICON}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
};

/** A figure with its line and source ("42%", "9 of 9"). */
export function Stat({ figure, text, source }: { figure: string; text: string; source: string }) {
  return (
    <div className="flex gap-[18px] items-center py-[18px] px-[20px] rounded-[18px] bg-[#faf8fd] border border-[#ece6f5]">
      <span className={`flex-none font-serif font-semibold text-[36px] leading-[1] ${GRAD_TEXT}`}>
        {figure}
      </span>
      <span className="flex flex-col gap-[4px]">
        <span className="text-[15px] leading-[1.5] text-ap-ink">{text}</span>
        <span className="text-[12px] text-ap-muted">{source}</span>
      </span>
    </div>
  );
}

function PartOne({ copy }: { copy: (typeof THEORY)["one"] }) {
  return (
    <div className="g2 gap-y-[32px] gap-x-[40px] items-start">
      <div className="flex flex-col gap-[16px] min-w-0">
        <h3 className={H3}>
          <RichText parts={copy.title} />
        </h3>
        {copy.paragraphs.map((p, i) => (
          <p key={i} className={BODY}>
            <RichText parts={p} />
          </p>
        ))}
      </div>
      <div className="flex flex-col gap-[14px]">
        <div className="text-[12px] font-bold tracking-[.1em] uppercase text-ap-muted">
          {copy.sourcesTitle}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-[8px]">
          {copy.sources.map((s) => (
            <div
              key={s.icon}
              className="flex items-center gap-[12px] py-[10px] px-[14px] rounded-[16px] bg-white border border-[#ece6f5]"
            >
              <span className="flex-none w-[40px] h-[40px] rounded-[12px] bg-ap-lilac inline-flex items-center justify-center">
                {SOURCE_ICONS[s.icon]}
              </span>
              <span className="text-[14px] font-bold leading-[1.3] text-ap-ink">{s.label}</span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-[12px] py-[16px] px-[18px] rounded-[18px] bg-ap-lilac">
          <svg {...ICON} width={22} height={22}>
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span className="text-[14px] leading-[1.5] text-ap-ink">
            <RichText parts={copy.merge} b="" />
          </span>
        </div>
      </div>
    </div>
  );
}

function PartTwo({ copy }: { copy: (typeof THEORY)["two"] }) {
  const chips = (items: string[], bg: string) => (
    <div className="flex flex-wrap gap-[6px]">
      {items.map((item) => (
        <span
          key={item}
          className={`text-[13px] font-semibold py-[7px] px-[12px] rounded-full text-ap-ink ${bg}`}
        >
          {item}
        </span>
      ))}
    </div>
  );
  return (
    <div className="flex flex-col gap-[28px]">
      <div className="g2 gap-y-[32px] gap-x-[40px] items-start">
        <div className="flex flex-col gap-[16px] min-w-0">
          <h3 className={H3}>
            <RichText parts={copy.title} />
          </h3>
          {copy.paragraphs.map((p, i) => (
            <p key={i} className={BODY}>
              <RichText parts={p} />
            </p>
          ))}
        </div>
        <div className="flex flex-col gap-[18px] pt-[6px] min-w-0">
          <div className="flex flex-col gap-[10px]">
            <div className="text-[13px] font-bold text-ap-good">{copy.accelerator}</div>
            {chips(copy.accelerators, "bg-[#e7f4ee]")}
          </div>
          <div className="flex flex-col gap-[10px]">
            <div className="text-[13px] font-bold text-[#b2452a]">{copy.brakes}</div>
            {chips(copy.brakeItems, "bg-[#fdece6]")}
          </div>
          <Stat figure={copy.stat} text={copy.statText} source={copy.statSource} />
          <p className="m-0 font-serif italic text-[17px] leading-[1.45] text-ap-ink">
            {copy.simply}
          </p>
        </div>
      </div>
    </div>
  );
}

function PartThree({ copy }: { copy: (typeof THEORY)["three"] }) {
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="flex flex-col gap-[14px] max-w-[680px]">
        <h3 className={H3}>
          <RichText parts={copy.title} />
        </h3>
        <p className={BODY}>{copy.intro}</p>
      </div>
      <ol className="g4 m-0 p-0 list-none gap-[12px]">
        {copy.loop.map((step, i) => (
          <li
            key={step.text}
            className="bg-[#faf8fd] rounded-[18px] p-[20px] flex flex-col gap-[8px]"
          >
            <span
              className={`font-serif font-semibold text-[22px] leading-[1] ${GRAD_TEXT}`}
              aria-hidden="true"
            >
              {i + 1}
            </span>
            <div className="font-serif text-[18px] leading-[1.3] text-ap-ink">
              <RichText parts={step.title} b="" />
            </div>
            <p className="m-0 text-[14px] leading-[1.55] text-ap-body">{step.text}</p>
          </li>
        ))}
      </ol>
      <p className={`${BODY} max-w-[720px]`}>
        <RichText parts={copy.after} />
      </p>
      <div className="max-w-[560px]">
        <Stat figure={copy.stat} text={copy.statText} source={copy.statSource} />
      </div>
    </div>
  );
}

function PartFour({
  copy,
  shifts,
  moreBeliefs,
}: {
  copy: (typeof THEORY)["four"];
  shifts: Shift[];
  moreBeliefs: string[];
}) {
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="flex flex-col gap-[14px] max-w-[680px]">
        <h3 className={H3}>
          <RichText parts={copy.title} />
        </h3>
        <p className={BODY}>{copy.intro}</p>
      </div>
      <div className="g2 gap-[14px]">
        {shifts.map((b) => (
          <div
            key={b.shift}
            className="rounded-[20px] p-[22px] flex flex-col gap-[10px] bg-transparent border border-ap-track"
          >
            <div className="font-serif italic font-normal text-[16px] leading-[1.2] text-[#a65a42] line-through decoration-[#a65a42] [text-decoration-thickness:1.5px]">
              {b.shadow}
            </div>
            <div className="mt-[6px] inline-flex items-center gap-[6px] text-[12px] font-extrabold tracking-[.12em] uppercase text-[#2e6b47]">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
              {copy.shift}
            </div>
            <div className="font-serif italic font-normal text-[16px] leading-[1.2] text-[#2e6b47]">
              {b.shift}
            </div>
            <p className="m-0 text-[14px] leading-[1.6] text-ap-body">{b.text}</p>
            <div className="mt-auto pt-[4px] text-[12px] text-ap-muted">{b.src}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-[12px] pt-[22px] [border-top:1px_solid_#e9e6ee]">
        <div className="text-[14px] font-bold text-ap-ink">{copy.moreTitle}</div>
        <ul className="m-0 p-0 list-none flex flex-wrap gap-[8px]">
          {moreBeliefs.map((m) => (
            <li
              key={m}
              className="py-[7px] px-[14px] rounded-full bg-[#fdf0ec] border border-[#f6d9cf] font-serif italic text-[15px] leading-[1.4] text-[#a65a42]"
            >
              {m}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * "The Theory" (#why): why the watcher shows up, in four parts. The parts are drawn here, on the
 * server; TheoryParts only switches between them (tabs and a footer on wider screens, a swipe
 * strip with a pager on phones). The takeaways close the section.
 *
 * `children` (the Mira block) sits inside this section after its content, as on the board, so
 * the section's lilac bottom padding shows as a band under the white Mira block.
 */
export function Theory({
  copy,
  tabs,
  shifts,
  moreBeliefs,
  children,
}: {
  copy: typeof THEORY;
  tabs: string[];
  shifts: Shift[];
  moreBeliefs: string[];
  children?: ReactNode;
}) {
  return (
    <TheorySection
      copy={copy}
      tabs={tabs}
      parts={[
        <PartOne key="1" copy={copy.one} />,
        <PartTwo key="2" copy={copy.two} />,
        <PartThree key="3" copy={copy.three} />,
        <PartFour key="4" copy={copy.four} shifts={shifts} moreBeliefs={moreBeliefs} />,
      ]}
      after={children}
    />
  );
}

/**
 * Any guide's theory section: its heading, its parts and the takeaways. `children` sits between
 * the parts and the takeaways (the second guide's data card), `after` under them all.
 */
export function TheorySection({
  copy,
  tabs,
  parts,
  children,
  after,
}: {
  copy: Omit<typeof THEORY, "one" | "two" | "three" | "four">;
  tabs: string[];
  parts: ReactNode[];
  children?: ReactNode;
  after?: ReactNode;
}) {
  return (
    <section
      className="bg-ap-lilac pt-[56px] pb-[80px] max-[640px]:pt-[48px] max-[640px]:pb-[56px]"
      id="why"
    >
      {/* The board's empty "Guide progress" row, empty grid and empty last block each add one
          40px gap: kept as margins, without the empty link a keyboard would land on. */}
      <div className="wrap flex flex-col gap-[40px]">
        <div className="flex flex-col gap-[16px] min-w-0 mt-[40px]">
          <h2 className={H2}>{copy.title}</h2>
          <p className={H2_LINE}>{copy.lead}</p>
          {copy.paragraphs.map((p, i) => (
            <p key={i} className={BODY}>
              <RichText parts={p} />
            </p>
          ))}
        </div>

        <TheoryParts
          tabs={tabs}
          copy={{
            navLabel: copy.navLabel,
            back: copy.back,
            next: copy.next,
            toPractices: copy.toPractices,
            prevPart: copy.prevPart,
            nextPart: copy.nextPart,
            part: copy.part,
            slide: copy.slide,
          }}
          parts={parts}
        />

        {children}

        <div
          className={`${after ? "mb-[40px] " : ""}bg-white rounded-[27px] p-[40px] flex flex-col gap-[28px] ${CARD_SHADOW}`}
        >
          <div className="flex flex-wrap gap-y-[24px] gap-x-[48px] items-start">
            <div className="flex-[1_1_220px] flex flex-col gap-[8px]">
              <h3 className="m-0 font-serif font-medium text-[32px] leading-[1.2] text-ap-ink">
                {copy.takeaways.title}
              </h3>
            </div>
            <ol className="flex-[2_1_480px] m-0 p-0 list-none flex flex-col gap-[18px]">
              {copy.takeaways.items.map((item, i) => (
                <li key={i} className="flex gap-[14px] items-start">
                  <span
                    className={`flex-none font-serif font-semibold text-[28px] leading-[1] ${GRAD_TEXT}`}
                    aria-hidden="true"
                  >
                    {i + 1}
                  </span>
                  <span className="text-[17px] leading-[1.5] text-ap-body">
                    <RichText parts={item} />
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
      {after}
    </section>
  );
}
