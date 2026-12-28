import Image from "next/image";
import type { FC, ReactNode } from "react";

import { BODY_CONFIDENCE_GUIDE, GUIDE_PRICE_CENTS } from "@features/guide-purchase/logic/journey";
import { UNLOCK_COPY } from "@features/guide-purchase/ui/unlockContent";
import { useGuideCheckout } from "@features/guide-purchase/ui/useGuideCheckout";
import { GradientText, IconTile } from "@features/survey/ui/sheets/parts";

import { nextStepAction, SOON_REQUEST } from "../actions";
import { Md } from "../Md";
import { NotSaved, useSavedSwitch } from "../savedSwitch";
import { s, type ScreenProps } from "../types";
import { nextStepCards, type CardIds, type NextStepCard } from "./nextStepCards";
import { Faces, MiraAvatar } from "./reason-product";

/** What a card's button asks for (ui/report/actions.ts does it unless a test passes `onAction`). */
export type NextStepAction =
  | { kind: "guide"; guide: "BC" | "NP"; cents: number }
  | { kind: "soon"; key: "A" | "B" | "NP"; on: boolean }
  | { kind: "explore" };

type Text = (id?: string) => string;

/** One price everywhere, the guide's own (Mark, 21 Dec 2026, M1): the report shows what its page asks. */
const GUIDE_PRICE = `€${(GUIDE_PRICE_CENTS / 100).toFixed(2)}`;
/** Our words, not the Text Library's: the library has no rows for what isn't ready yet (M2). */
const COMING_SOON = "Coming soon";
const NOTIFY = "Notify me when it’s ready";
const NOTIFIED = "Thanks. This guide is still being written. We’ll email you the day it’s ready.";
/** The team looks for one by hand (Mark, 23 Dec 2026, M15; server/therapistRequest.ts). */
const THERAPIST_ASKED = "Thanks. We’ll look for a therapist who fits you and email you.";
/** Answers false when a "notify me" couldn't be stored. */
type Act = (a: NextStepAction) => void | Promise<boolean>;
/** Whether we hold this coming-soon card's request. */
type Held = (key: keyof typeof SOON_REQUEST) => boolean;

/** The cards' face on the boards; what is drawn in Manrope on them goes back to it with font-sans. */
const JAKARTA = "font-['Plus_Jakarta_Sans',Manrope,system-ui,sans-serif]";
const CARD = `flex flex-col gap-2.5 rounded-[20px] border-2 border-transparent p-4 [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box] ${JAKARTA}`;
const HEAD = "font-serif text-[18px] font-semibold leading-[1.25] text-[#161021]";
const TEXT = "leading-[1.5] text-[#3f3a4d]";
const BUTTON =
  "flex w-full items-center justify-center gap-2 rounded-full bg-[linear-gradient(90deg,#fe6839_0%,#d27aa8_50%,#a58cf4_100%)] p-[11px] text-[14px] font-bold text-white shadow-[0_10px_22px_-12px_rgba(191,102,217,0.75)] focus-visible-ring disabled:opacity-40";
const GUIDE_BUTTON =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[linear-gradient(90deg,#ff6a3d,#a78bfa)] px-3 py-2.5 text-[18px] font-bold leading-6 text-white focus-visible-ring disabled:opacity-40 max-[359px]:text-[16px]";

/** A line whose last words are in the gradient's italics, as the boards set them. */
const Tail: FC<{ text: string; words: number; newLine?: boolean }> = ({ text, words, newLine }) => {
  const all = text.split(" ");
  if (all.length <= words) return text;
  return (
    <>
      {all.slice(0, -words).join(" ")} {newLine && <br />}
      <GradientText italic>{all.slice(-words).join(" ")}</GradientText>
    </>
  );
};

const Svg: FC<{ size: number; stroke: string; width?: number; children: ReactNode }> = ({
  size,
  stroke,
  width = 2,
  children,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={stroke}
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
);
const TICK = <path d="M4 12.5l5 5L20 6.5" />;
const BELL = (
  <>
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </>
);

/** A point's green tick. */
const Ticked: FC<{ className: string }> = ({ className }) => (
  <span
    aria-hidden
    className={`flex flex-none items-center justify-center rounded-full bg-[#e8f4ee] ${className}`}
  >
    <Svg size={12} stroke="#2e7d5b" width={3}>
      {TICK}
    </Svg>
  </span>
);

/**
 * Body Confidence at its one price, by its own page's checkout (Mark, 21 Dec 2026, M1): one press
 * opens one, and a checkout that can't open says why here.
 */
const BuyGuide: FC<{ ids: CardIds; t: Text; act: Act }> = ({ ids, t, act }) => {
  const { start, state } = useGuideCheckout({
    guide: BODY_CONFIDENCE_GUIDE,
    priceCents: GUIDE_PRICE_CENTS,
  });
  const opening = state.status === "redirecting";
  const [guarantee, ...once] = t(ids.foot).split(" · ");
  return (
    <>
      <button
        type="button"
        disabled={opening}
        aria-busy={opening || undefined}
        onClick={() => {
          void act({ kind: "guide", guide: "BC", cents: GUIDE_PRICE_CENTS });
          void start("card", "libido-report");
        }}
        className={GUIDE_BUTTON}
      >
        {t(ids.button).replace("{price}", GUIDE_PRICE).trim()}
        <span aria-hidden>→</span>
      </button>
      <p role="status" className="sr-only">
        {opening ? UNLOCK_COPY.checkout.starting : ""}
      </p>
      {state.status === "error" && (
        <p role="alert" className="text-center text-[13px] leading-[19px] text-[#b42318]">
          {state.message}
        </p>
      )}
      <div className="flex flex-col gap-2">
        {/* The board's green (#00892f) one shade darker: 4.5:1 on this card. */}
        <p className="flex items-center justify-center gap-2 text-[14px] font-bold leading-5 text-[#00832d]">
          <Svg size={20} stroke="currentColor" width={2.4}>
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="M9 12l2 2 4-4" />
          </Svg>
          {guarantee}
        </p>
        <p className="text-center font-sans text-[13px] leading-5 text-[#4b5563]">
          {once.join(" · ")}
        </p>
      </div>
    </>
  );
};

/** Novelty and Play, which isn't written yet (M2), or a therapist: a press keeps the wish and says so. */
const NotifyButton: FC<{
  which: "NP" | "A";
  label: string;
  thanks: string;
  held: Held;
  act: Act;
}> = ({ which, label, thanks, held, act }) => {
  const { on, failed, set } = useSavedSwitch(held(which), (next) =>
    act({ kind: "soon", key: which, on: next })
  );
  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        onClick={() => void set(!on)}
        className={which === "NP" ? GUIDE_BUTTON : BUTTON}
      >
        {on && (
          <Svg size={14} stroke="#fff" width={3}>
            {TICK}
          </Svg>
        )}
        {label}
      </button>
      {on && (
        <p role="status" className="text-center text-[13px] leading-[19px] text-[#3f3a4d]">
          {thanks}
        </p>
      )}
      {failed && <NotSaved />}
    </>
  );
};

/**
 * A guide, one that sells and one that is coming: the boards' box (Piece-5edd, NP-Guide-Card-Box). It
 * asks the one price Mark chose on 21 Dec 2026 (M1), so their price choice of 15 Dec isn't here.
 */
const GuideCard: FC<{ guide: "BC" | "NP"; ids: CardIds; t: Text; held: Held; act: Act }> = ({
  guide,
  ids,
  t,
  held,
  act,
}) => (
  <div
    className={`relative mt-3.5 flex flex-col gap-3.5 rounded-[20px] border-[1.5px] border-[#baa2fa] bg-[#f5f6ff] px-[18px] pb-5 pt-[30px] ${JAKARTA}`}
  >
    <span className="absolute -top-[13.5px] left-1/2 flex h-6 -translate-x-1/2 items-center whitespace-nowrap rounded-full bg-[linear-gradient(180deg,#6668f7,#5c5ef2)] px-[13px] text-[12px] font-bold uppercase text-white shadow-[0_6px_12px_-2px_rgba(254,106,61,0.28)]">
      {guide === "NP" ? COMING_SOON : t(ids.badge)}
    </span>
    <h2 className="font-serif text-[24px] font-bold leading-[30px] text-[#5558f0] [text-wrap:balance]">
      {t(ids.head)}
    </h2>
    <p className="text-[15px] leading-[23px] text-[#4b5563]">{t(ids.text)}</p>
    {/* The boards rule off the first and the third point only. */}
    <ul role="list" className="border-b border-[#efedf2] pb-3.5 font-sans">
      {ids.points?.map((id) => (
        <li
          key={id}
          className="flex items-start gap-[9px] border-[#efedf2] py-2.5 text-[14px] leading-[21px] text-[#3f3a4d] last:pb-0.5 odd:border-t"
        >
          <Ticked className="h-6 w-6" />
          {/* The row's bold title is a line of its own on the board, without its full stop. */}
          <Md text={t(id).replace(/^\*\*(.+?)\.?\*\* /, "**$1**\n")} className="pt-px" />
        </li>
      ))}
    </ul>
    {guide === "NP" ? (
      <NotifyButton which="NP" label={NOTIFY} thanks={NOTIFIED} held={held} act={act} />
    ) : (
      <BuyGuide ids={ids} t={t} act={act} />
    )}
  </div>
);

const MiraCard: FC<{ ids: CardIds; t: Text }> = ({ ids, t }) => (
  <div className={CARD}>
    <div className="flex items-center gap-3.5">
      <MiraAvatar small />
      <h2 className={HEAD}>{t(ids.head)}</h2>
    </div>
    <p className={`${TEXT} text-[13.5px]`}>{t(ids.text)}</p>
    <ul role="list" className="flex flex-col gap-[7px]">
      {ids.points?.map((id) => (
        <li key={id} className="flex items-start gap-2.5 text-[14px] leading-[21px] text-[#3a3444]">
          <Ticked className="h-[22px] w-[22px]" />
          <Md text={t(id)} />
        </li>
      ))}
    </ul>
    {/* The guide's name in bold, which the library's row doesn't mark. */}
    <Md
      as="p"
      text={t(ids.foot).replace(/\bthe (.+) guide\b/, "the **$1** guide")}
      className="text-[12.5px] leading-[18px] text-[#6b6678] [&_strong]:text-[#3f3a4d]"
    />
  </div>
);

type SoonProps = { ids: CardIds; t: Text; held: Held; act: Act };

/** The therapist (gen.py's "soon" card A, open since Mark's M15). */
const TherapistCard: FC<SoonProps> = ({ ids, t, held, act }) => (
  <div className={CARD}>
    <div className="flex items-center gap-3">
      <Faces shadow="shadow-[0_0_0_1px_#e6e3eb,0_6px_14px_-6px_rgba(60,30,110,0.35)]" />
      <h2 className={HEAD}>
        <Tail text={t(ids.head)} words={2} newLine />
      </h2>
    </div>
    <p className={`${TEXT} text-[13px]`}>{t(ids.text)}</p>
    <NotifyButton which="A" label={t(ids.button)} thanks={THERAPIST_ASKED} held={held} act={act} />
  </div>
);

/** Coming soon, B: the stress guide, its cover and a "notify me" tick. */
const StressCard: FC<SoonProps> = ({ ids, t, held, act }) => {
  const { on, failed, set } = useSavedSwitch(held("B"), (next) =>
    act({ kind: "soon", key: "B", on: next })
  );
  // "Stress & Burnout guide · Coming soon · title · subtitle · what's in it": the cover's lines.
  const [series, soon, title = "", subtitle, ...inside] = t(ids.cover).split(" · ");
  const [, first, second] = /^(.+?,) (.+)$/.exec(title) ?? [, title];
  // The pitch's bold lead is a line of its own on the board, without its full stop.
  const [, lead, rest] = /^\*\*(.+?)\.?\*\* ?([^]*)$/.exec(t(ids.pitch)) ?? [, , t(ids.pitch)];
  return (
    <div className={CARD}>
      <h2 className={HEAD}>{t(ids.head)}</h2>
      <p className={`${TEXT} text-[13px]`}>{t(ids.text)}</p>
      <div className="flex flex-col gap-3.5 rounded-2xl border border-[#e9e6ee] bg-white p-3.5 font-sans">
        <div className="flex items-center gap-3.5">
          {/* The guide's cover, drawn at 360 × 504 and shown at 64 × 90. */}
          <div aria-hidden className="relative h-[90px] w-16 flex-none overflow-hidden rounded">
            <span className="absolute -right-[17px] top-[9px] z-[2] w-[62px] rotate-[40deg] bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)] py-0.5 text-center text-[6px] font-extrabold uppercase tracking-[0.06em] text-white">
              {t(ids.badge)}
            </span>
            <div className="relative h-full overflow-hidden rounded opacity-65 shadow-[0_0_0_1px_rgba(22,16,33,0.08),0_10px_18px_-10px_rgba(22,16,33,0.55)]">
              <div className="absolute left-0 top-0 flex h-[504px] w-[360px] origin-top-left scale-[0.17778] flex-col pb-[26px] pl-10 pr-[30px] pt-7 [background:radial-gradient(circle_at_100%_0%,rgba(254,104,57,0.2)_0%,rgba(254,104,57,0)_42%),radial-gradient(circle_at_0%_100%,rgba(149,142,246,0.26)_0%,rgba(191,102,217,0.08)_30%,rgba(149,142,246,0)_48%),#fff]">
                <span className="absolute inset-y-0 left-0 w-4 bg-[linear-gradient(90deg,rgba(22,16,33,0.1),rgba(22,16,33,0.02))] shadow-[inset_-1px_0_0_rgba(22,16,33,0.08)]" />
                <span className="absolute inset-y-0 right-0 w-[7px] bg-[repeating-linear-gradient(90deg,rgba(22,16,33,0.16)_0_1px,rgba(22,16,33,0.03)_1px_2px)]" />
                <span className="whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.16em]">
                  <span className="bg-[linear-gradient(105deg,#fe6839_0%,#bf66d9_55%,#958ef6_100%)] bg-clip-text text-transparent">
                    {series}
                  </span>
                  <span className="mt-1.5 block text-[#6b6678]">{soon}</span>
                </span>
                <span className="mt-auto font-serif text-[38px] font-medium leading-[43px] tracking-[-0.5px] text-[#161021]">
                  {first}
                  {second && (
                    <>
                      <br />
                      <GradientText italic>{second}</GradientText>
                    </>
                  )}
                </span>
                <span className="mt-3 text-[14px] leading-[21px] text-[#4a4558]">{subtitle}</span>
                <span className="mt-4 whitespace-nowrap border-t border-[rgba(22,16,33,0.12)] pt-3 text-[11px] font-semibold tracking-[0.01em] text-[#4a4558]">
                  {inside.join(" · ")}
                </span>
                <span className="mt-[18px] flex items-center gap-1.5 text-[11px] text-[#161021]">
                  <Image
                    src="/libido-blueprint/mark.svg"
                    alt=""
                    width={20}
                    height={20}
                    unoptimized
                  />
                  <span className="flex flex-col gap-px">
                    <i className="font-serif leading-[11px]">applied</i>
                    <b className="leading-3 tracking-[-0.01em]">psychometrics</b>
                  </span>
                </span>
              </div>
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {lead && (
              <p className="font-serif text-[18px] font-medium leading-[23px] text-[#161021]">
                <Tail text={lead} words={2} />
              </p>
            )}
            <p className="text-[13px] leading-[19px] text-[#4a4558]">{rest}</p>
          </div>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5 border-t border-[#efedf2] pt-3">
          <input
            type="checkbox"
            checked={on}
            onChange={() => void set(!on)}
            className="peer sr-only"
          />
          <span
            aria-hidden
            className="mt-px flex h-5 w-5 flex-none items-center justify-center rounded-md border-[1.5px] border-[#6b5b95] bg-white text-transparent peer-checked:bg-[#6b5b95] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[#795fc8] peer-focus-visible:ring-offset-2"
          >
            <Svg size={12} stroke="currentColor" width={3.2}>
              {TICK}
            </Svg>
          </span>
          <span className="flex items-center gap-1.5 text-[14px] leading-[21px] text-[#3f3a4d]">
            {t(ids.button)}
            <Svg size={14} stroke="#795fc8">
              {BELL}
            </Svg>
          </span>
        </label>
        {failed && <NotSaved />}
      </div>
    </div>
  );
};

const ExploreCard: FC<{ ids: CardIds; t: Text; act: Act }> = ({ ids, t, act }) => (
  <div className={CARD}>
    <div className="flex items-center gap-2.5">
      <IconTile>
        <Svg size={15} stroke="currentColor" width={1.8}>
          <circle cx="12" cy="12" r="9" />
          <path d="m15.5 8.5-2 5-5 2 2-5z" />
        </Svg>
      </IconTile>
      <h2 className={HEAD}>
        <Tail text={t(ids.head)} words={3} />
      </h2>
    </div>
    <p className={`${TEXT} text-[13px]`}>{t(ids.text)}</p>
    <button type="button" onClick={() => void act({ kind: "explore" })} className={BUTTON}>
      {t(ids.button)}
    </button>
  </div>
);

const Card: FC<{ card: NextStepCard; t: Text; held: Held; act: Act }> = ({
  card,
  t,
  held,
  act,
}) => {
  if (card.kind === "guide")
    return <GuideCard guide={card.key} ids={card.ids} t={t} held={held} act={act} />;
  if (card.kind === "mira") return <MiraCard ids={card.ids} t={t} />;
  if (card.kind === "soon") {
    const Soon = card.key === "A" ? TherapistCard : StressCard;
    return <Soon ids={card.ids} t={t} held={held} act={act} />;
  }
  return <ExploreCard ids={card.ids} t={t} act={act} />;
};

/**
 * Story 14 (boards Report-Mia-14, Daniel-15, Clara-14): up to three cards, as gen.py picks them
 * (nextStepCards.ts), and "Maybe later" to the next page. Every word is a C14 row of the Text
 * Library, but for that link and the few named above.
 */
const NextStep: FC<ScreenProps & { onAction?: Act }> = ({
  payload,
  go,
  onRequest,
  onAction = nextStepAction,
}) => {
  const t: Text = (id) => (id ? s(payload, id) : "");
  const held: Held = (key) => payload.requests.some((r) => r.kind === SOON_REQUEST[key]);
  const act: Act = async (a) => {
    const saved = (await onAction(a)) !== false;
    if (saved && a.kind === "soon") onRequest?.(SOON_REQUEST[a.key], a.on);
    return saved;
  };
  const cards = nextStepCards(payload.report);
  return (
    <div className="flex flex-col gap-[22px]">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {t("C14-HEAD")}
      </h1>
      <p className="text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]">
        {t(`C14-INTRO-${cards.length}`)}
      </p>
      {/* role="list": Safari drops a list's role once its bullets are styled away. */}
      <ul role="list" className="-mx-[8.5px] flex flex-col">
        {cards.map((card) => (
          <li
            key={`${card.kind}-${card.key}`}
            className={`pb-1.5 ${card.kind === "guide" ? "pt-0.5" : "pt-4"}`}
          >
            <Card card={card} t={t} held={held} act={act} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => go("track")}
        className="relative self-center text-[13px] font-semibold text-[#6b6678] after:absolute after:-inset-3 after:content-[''] focus-visible-ring"
      >
        Maybe later
      </button>
    </div>
  );
};

export default NextStep;
