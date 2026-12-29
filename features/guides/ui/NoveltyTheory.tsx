import type { ReactNode } from "react";
import type { THEORY } from "@features/guides/content/novelty-play";
import type { Rich } from "@features/guides/content/body-confidence";
import { RichText } from "./RichText";
import { Stat, TheorySection } from "./Theory";
import { BODY, CARD_SHADOW, GRAD_TEXT, H3, ICON } from "./styles";

type Copy = typeof THEORY;

/** The usual sequence's four steps: when, the signals, the order, the ending. */
const LIST_ICONS: Record<Copy["one"]["list"][number]["icon"], ReactNode> = {
  clock: (
    <svg {...ICON}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  eye: (
    <svg {...ICON}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  list: (
    <svg {...ICON}>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  ),
  flag: (
    <svg {...ICON}>
      <path d="M4 22V4M4 4h12l-2 4 2 4H4" />
    </svg>
  ),
};

const LABEL = "text-[12px] font-bold text-ap-muted";
const BULLETS =
  "m-0 pl-[18px] list-disc flex flex-col gap-[6px] text-[14px] leading-[1.5] text-ap-body";

/** Every part's two columns: what happens on the left, how it looks on the right. */
function Part({
  title,
  paragraphs,
  children,
}: {
  title: Rich;
  paragraphs: Rich[];
  children: ReactNode;
}) {
  return (
    <div className="g2 gap-y-[32px] gap-x-[40px] items-start">
      <div className="flex flex-col gap-[16px] min-w-0">
        <h3 className={H3}>
          <RichText parts={title} />
        </h3>
        {paragraphs.map((p, i) => (
          <p key={i} className={BODY}>
            <RichText parts={p} />
          </p>
        ))}
      </div>
      <div className="flex flex-col gap-[14px] min-w-0">{children}</div>
    </div>
  );
}

function Note({ parts }: { parts: Rich }) {
  return (
    <div className="flex items-center gap-[12px] py-[16px] px-[18px] rounded-[18px] bg-ap-lilac">
      <svg {...ICON} width={22} height={22}>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <span className="text-[14px] leading-[1.5] text-ap-ink">
        <RichText parts={parts} b="" />
      </span>
    </div>
  );
}

function PartOne({ copy }: { copy: Copy["one"] }) {
  return (
    <Part title={copy.title} paragraphs={copy.paragraphs}>
      <div className={LABEL}>{copy.listTitle}</div>
      <ul className="m-0 p-0 list-none flex flex-col gap-[8px]">
        {copy.list.map((s) => (
          <li
            key={s.icon}
            className="flex items-center gap-[12px] py-[10px] px-[14px] rounded-[16px] bg-white border border-[#ece6f5]"
          >
            <span className="flex-none w-[40px] h-[40px] rounded-[12px] bg-ap-lilac inline-flex items-center justify-center">
              {LIST_ICONS[s.icon]}
            </span>
            <span className="text-[14px] font-bold leading-[1.35] text-ap-ink">{s.label}</span>
          </li>
        ))}
      </ul>
      <Stat figure={copy.stat} text={copy.statText} source={copy.statSource} />
    </Part>
  );
}

function PartTwo({ copy }: { copy: Copy["two"] }) {
  return (
    <Part title={copy.title} paragraphs={copy.paragraphs}>
      {/* Side by side while each has 140px, else stacked: "Reassurance" ran out of its card. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-[10px]">
        {[
          { ...copy.love, bg: "bg-ap-lilac" },
          { ...copy.desire, bg: "bg-[#fff1ea]" },
        ].map((side) => (
          <div
            key={side.title}
            className={`min-w-0 flex flex-col gap-[10px] p-[20px] rounded-[20px] ${side.bg}`}
          >
            <div className="font-serif text-[20px] text-ap-ink">{side.title}</div>
            <ul className={BULLETS}>
              {side.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <Note parts={copy.note} />
    </Part>
  );
}

function PartThree({ copy }: { copy: Copy["three"] }) {
  return (
    <Part title={copy.title} paragraphs={copy.paragraphs}>
      <div className={LABEL}>{copy.listTitle}</div>
      <ol className="m-0 p-0 list-none flex flex-col gap-[8px]">
        {copy.list.map((item, i) => (
          <li
            key={item.title}
            className="flex items-start gap-[14px] py-[14px] px-[18px] rounded-[16px] bg-[#fbf3e2]"
          >
            <span
              className="flex-none font-serif font-semibold text-[20px] leading-[1.2] text-[#7a4e12]"
              aria-hidden="true"
            >
              {i + 1}
            </span>
            <span className="flex flex-col gap-[2px]">
              <span className="text-[15px] font-bold text-ap-ink">{item.title}</span>
              <span className="text-[13px] leading-[1.45] text-[#6b5a3a]">{item.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </Part>
  );
}

function PartFour({ copy }: { copy: Copy["four"] }) {
  const quote = "font-serif italic text-[21px] leading-[1.35]";
  return (
    <Part title={copy.title} paragraphs={copy.paragraphs}>
      <div className="flex flex-col gap-[8px] py-[22px] px-[24px] rounded-[20px] bg-ap-ink">
        <span className="text-[12px] font-bold text-[#c3bbd8]">{copy.said.label}</span>
        <span className={`${quote} text-white`}>{copy.said.quote}</span>
        <span className="mt-[8px] text-[12px] font-bold text-[#c3bbd8]">{copy.heard.label}</span>
        <span className={`${quote} ${GRAD_TEXT}`}>{copy.heard.quote}</span>
      </div>
      <div className="grid grid-cols-2 gap-[10px]">
        {[
          { ...copy.invites, bg: "bg-ap-lilac", ink: "text-ap-link" },
          { ...copy.holds, bg: "bg-[#fff1ea]", ink: "text-[#b4532a]" },
        ].map((side) => (
          <div
            key={side.title}
            className={`min-w-0 flex flex-col gap-[8px] p-[18px] rounded-[18px] ${side.bg}`}
          >
            <span className={`text-[13px] font-bold ${side.ink}`}>{side.title}</span>
            <span className="text-[14px] leading-[1.55] text-ap-body">{side.text}</span>
          </div>
        ))}
      </div>
      <Stat figure={copy.stat} text={copy.statText} source={copy.statSource} />
    </Part>
  );
}

function PartFive({ copy }: { copy: Copy["five"] }) {
  return (
    <Part title={copy.title} paragraphs={copy.paragraphs}>
      <div className={LABEL}>{copy.listTitle}</div>
      <ul className="m-0 p-0 list-none flex flex-col gap-[8px]">
        {copy.list.map((swap) => (
          <li
            key={swap.from}
            className="grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)] items-center gap-[8px] py-[12px] px-[14px] rounded-[16px] bg-white border border-[#ece6f5]"
          >
            <span className="text-[14px] leading-[1.4] text-ap-muted">{swap.from}</span>
            <span className="text-center font-bold text-[#bf66d9]" aria-hidden="true">
              →
            </span>
            <span className="text-[14px] font-bold leading-[1.4] text-ap-ink">{swap.to}</span>
          </li>
        ))}
      </ul>
      <Note parts={copy.note} />
    </Part>
  );
}

/** "In our data": the shares of women and men, as bars. The number beside each bar says it too. */
function DataCard({ copy }: { copy: Copy["data"] }) {
  const bar = (who: string, share: number, fill: string) => (
    <div className="flex items-center gap-[10px]">
      <span className="flex-none w-[52px] text-[12px] text-ap-muted">{who}</span>
      <span className="flex-1 h-[10px] rounded-full bg-[#f0eef4] overflow-hidden">
        <span
          className={`block h-[10px] rounded-full ${fill}`}
          style={{ width: `${share}%` }}
          aria-hidden="true"
        />
      </span>
      <span className="flex-none w-[44px] text-right text-[13px] font-bold text-ap-ink">
        {share}%
      </span>
    </div>
  );
  return (
    <div className={`bg-white rounded-[27px] p-[40px] ${CARD_SHADOW}`}>
      <div className="g2 gap-y-[28px] gap-x-[56px] items-start">
        <div className="flex flex-col gap-[14px] min-w-0">
          <div className="text-[12px] font-bold text-ap-plum">{copy.label}</div>
          <h3 className={H3}>
            <RichText parts={copy.title} />
          </h3>
          <p className={BODY}>
            <RichText parts={copy.text} />
          </p>
          <p className="m-0 text-[13px] leading-[1.6] text-ap-muted">{copy.source}</p>
        </div>
        <ul
          className="m-0 p-0 list-none flex flex-col gap-[18px] min-w-0"
          aria-label={copy.listLabel}
        >
          {copy.rows.map((row) => (
            <li key={row.label} className="flex flex-col gap-[6px]">
              <span className="text-[14px] font-bold text-ap-ink">{row.label}</span>
              {bar(copy.women, row.women, "bg-[#795fc8]")}
              {bar(copy.men, row.men, "bg-[#fe6839]")}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * The novelty and play guide's theory (#why), as "NP-Guide-desktop" draws it (28 Dec 2026): why
 * excitement fades, in five parts, then our data on what switches desire on.
 */
export function NoveltyTheory({ copy, tabs }: { copy: Copy; tabs: string[] }) {
  return (
    <TheorySection
      copy={copy}
      tabs={tabs}
      parts={[
        <PartOne key="1" copy={copy.one} />,
        <PartTwo key="2" copy={copy.two} />,
        <PartThree key="3" copy={copy.three} />,
        <PartFour key="4" copy={copy.four} />,
        <PartFive key="5" copy={copy.five} />,
      ]}
    >
      <DataCard copy={copy.data} />
    </TheorySection>
  );
}
