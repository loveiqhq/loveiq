import { useId, useState, type FC, type ReactNode } from "react";

import { IconTile } from "@features/survey/ui/sheets/parts";

import { nextStepAction } from "../actions";
import { Md } from "../Md";
import { s, type ScreenProps } from "../types";
import { nextStepCards, type CardIds, type NextStepCard } from "./nextStepCards";

/** What a card's button asks for (ui/report/actions.ts does it unless a test passes `onAction`). */
export type NextStepAction =
  | { kind: "guide"; guide: "BC" | "NP"; price: string }
  | { kind: "soon"; key: "A" | "B"; on: boolean }
  | { kind: "explore" };

type Text = (id?: string) => string;

/** Our words, not the Text Library's: the library has no row for a guide that isn't ready. */
const GUIDE_NOT_READY =
  "Thanks. This guide is still being written. We’ll email you the day it’s ready.";
type Act = (a: NextStepAction) => void;

const CARD =
  "flex flex-col gap-2.5 rounded-[20px] border-2 border-transparent p-4 [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box]";
const HEAD =
  "font-serif text-[18px] font-semibold leading-[1.25] text-[#161021] [text-wrap:balance]";
const TEXT = "text-[13.5px] leading-[1.5] text-[#3f3a4d] [text-wrap:pretty]";
/** Ink, not the boards' gradient: white on the gradient's ends is under AA contrast. */
const BUTTON =
  "flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#161021] px-5 py-2.5 text-[14px] font-bold text-white focus-visible-ring disabled:opacity-40";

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

/** Ticked points: a guide's three, Mira's two. */
const Points: FC<{ ids?: string[]; t: Text }> = ({ ids = [], t }) => (
  <ul role="list" className="flex flex-col gap-[7px]">
    {ids.map((id) => (
      <li key={id} className="flex items-start gap-2.5 text-[14px] leading-[21px] text-[#3a3444]">
        <span
          aria-hidden
          className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full bg-[#e8f4ee]"
        >
          <Svg size={12} stroke="#2e7d5b" width={3}>
            {TICK}
          </Svg>
        </span>
        <Md text={t(id)} />
      </li>
    ))}
  </ul>
);

/**
 * "€1,99 If money is tight · €3,99 Most fair (preselected) · … · Your own amount": each price with
 * its note, the one chosen at first, and the last, with no price, the reader's own amount.
 */
function parsePrices(row: string) {
  return row.split(" · ").map((part) => {
    const preselected = part.includes("(preselected)");
    const text = part.replace("(preselected)", "").trim();
    const m = /^(\S*\d\S*)\s+(.+)$/.exec(text);
    return { price: m?.[1] ?? null, note: m?.[2] ?? text, preselected };
  });
}
const OWN_AMOUNT = /^\d{1,4}([.,]\d{1,2})?$/;

/** A guide (compact guide box, 15 Dec 2026): pay what is fair sits behind a button that opens the prices. */
const GuideCard: FC<{ guide: "BC" | "NP"; ids: CardIds; t: Text; act: Act }> = ({
  guide,
  ids,
  t,
  act,
}) => {
  const uid = useId();
  const prices = parsePrices(t(ids.prices));
  const currency = prices.find((p) => p.price)?.price?.replace(/[\d.,]/g, "") ?? "";
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(() =>
    Math.max(
      0,
      prices.findIndex((p) => p.preselected)
    )
  );
  const [own, setOwn] = useState("");
  const [asked, setAsked] = useState(false);
  const chosen = prices[pick];
  const price = chosen?.price ?? (own ? `${currency}${own}` : "");
  return (
    <div className={CARD}>
      <span className="self-start rounded-full bg-[#f3ecff] px-2.5 py-1 text-[10px] font-extrabold uppercase leading-[14px] tracking-[1.2px] text-[#6b5b95]">
        {t(ids.badge)}
      </span>
      <h2 className={`${HEAD} text-[20px]`}>{t(ids.head)}</h2>
      <p className={TEXT}>{t(ids.text)}</p>
      <Points ids={ids.points} t={t} />
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${uid}-prices`}
        onClick={() => setOpen(!open)}
        className="mt-1 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-transparent px-5 py-2.5 text-[14.5px] font-extrabold text-[#3a2a55] focus-visible-ring [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box]"
      >
        {t(ids.open)}
        <span className={`flex motion-safe:transition-transform ${open ? "rotate-180" : ""}`}>
          <Svg size={14} stroke="#3a2a55" width={2.2}>
            <path d="M6 9l6 6 6-6" />
          </Svg>
        </span>
      </button>
      <p className="text-center text-[12.5px] leading-[18px] text-[#6b6678]">{t(ids.priceText)}</p>
      {open && (
        <fieldset id={`${uid}-prices`} className="border-t border-[#efedf2] pt-3">
          <legend className="float-left mb-3 w-full font-serif text-[16px] font-semibold leading-5 text-[#161021]">
            {t(ids.priceHead)}
          </legend>
          <div className="clear-left grid grid-cols-2 gap-2">
            {prices.map((p, i) => (
              <label key={p.note} className="flex">
                <input
                  type="radio"
                  name={`${uid}-price`}
                  checked={i === pick}
                  onChange={() => setPick(i)}
                  className="peer sr-only"
                />
                <span className="flex min-h-14 flex-1 cursor-pointer flex-col justify-center rounded-[14px] border-[1.5px] border-[#e9e6ee] bg-white px-3 py-2 peer-checked:border-[#795fc8] peer-checked:bg-[#f7f3ff] peer-focus-visible:ring-2 peer-focus-visible:ring-[#795fc8]">
                  {p.price && (
                    <span className="text-[15px] font-extrabold leading-5 text-[#161021]">
                      {p.price}
                    </span>
                  )}{" "}
                  <span className="text-[12px] leading-4 text-[#3f3a4d]">{p.note}</span>
                </span>
              </label>
            ))}
          </div>
          {chosen && !chosen.price && (
            <label className="mt-2 flex min-h-11 items-center gap-1.5 rounded-[14px] border-[1.5px] border-[#795fc8] px-3 text-[15px] font-bold text-[#161021] focus-within:ring-2 focus-within:ring-[#795fc8]">
              <span aria-hidden>{currency}</span>
              <input
                inputMode="decimal"
                autoComplete="off"
                maxLength={7}
                aria-label={chosen.note}
                value={own}
                onChange={(e) => setOwn(e.target.value.trim())}
                className="min-w-0 flex-1 bg-transparent py-2 text-[16px] outline-none"
              />
            </label>
          )}
          <button
            type="button"
            disabled={!chosen?.price && !OWN_AMOUNT.test(own)}
            onClick={() => {
              act({ kind: "guide", guide, price });
              setAsked(true);
            }}
            className={`${BUTTON} mt-3`}
          >
            {t(ids.button).replace("{price}", price).trim()}
          </button>
          {/* The Novelty and Play guide isn't written yet: the press is kept (with the price) instead. */}
          {asked && guide === "NP" && (
            <p role="status" className="mt-2 text-center text-[13px] leading-[19px] text-[#3f3a4d]">
              {GUIDE_NOT_READY}
            </p>
          )}
          <p className="mt-2 text-center text-[12px] leading-[17px] text-[#6b6678]">
            {t(ids.foot)}
          </p>
        </fieldset>
      )}
    </div>
  );
};

/** Mira's mark (Mark's next step board): a ring of dots, largest midway, in the brand gradient. */
const MIRA_DOTS: [number, number, number][] = [];
for (let i = 0; i < 15; i++) {
  const y = +(36.37 + 9.09 * i).toFixed(2);
  for (let x = i % 2 ? 37 : 31.75; x < 170; x += 10.5) {
    const d = Math.hypot(x - 100, y - 100);
    if (d > 29 && d < 70)
      MIRA_DOTS.push([x, y, +(4.6 * Math.exp(-(((d - 43) / 21) ** 2))).toFixed(2)]);
  }
}

const MiraCard: FC<{ ids: CardIds; t: Text }> = ({ ids, t }) => (
  <div className={CARD}>
    <div className="flex items-center gap-3.5">
      <span aria-hidden className="relative flex-none">
        <span className="flex h-14 w-14 items-center justify-center rounded-full border border-[#e6e3eb] bg-white shadow-[0_6px_14px_-6px_rgba(60,30,110,0.35)]">
          <svg viewBox="28 28 144 144" width="44" height="44">
            <defs>
              <linearGradient
                id="mira-dots"
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="36"
                x2="0"
                y2="164"
              >
                <stop offset="0" stopColor="#fe6839" />
                <stop offset="0.5" stopColor="#bf66d9" />
                <stop offset="1" stopColor="#958ef6" />
              </linearGradient>
            </defs>
            {MIRA_DOTS.map(([x, y, r]) => (
              <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill="url(#mira-dots)" />
            ))}
          </svg>
        </span>
        {/* WhatsApp, where she answers. */}
        <span className="absolute -bottom-0.5 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#25d366]">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.3 20.7l4.4-1.1A8.8 8.8 0 1 0 12 3.2z"
              stroke="#fff"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path
              d="M9.1 7.9c.2-.4.5-.4.7-.4h.5c.2 0 .4.1.5.4l.7 1.7c.1.2 0 .5-.1.6l-.5.6c-.1.2-.1.4 0 .5.6 1 1.4 1.8 2.4 2.4.2.1.4.1.5 0l.6-.6c.2-.2.4-.2.6-.1l1.6.8c.2.1.3.3.3.5v.5c0 .3-.1.6-.4.8-.5.4-1.2.6-1.9.5-2.6-.4-5.1-2.9-5.5-5.5-.1-.7.1-1.4.5-1.9z"
              fill="#fff"
            />
          </svg>
        </span>
      </span>
      <h2 className={HEAD}>{t(ids.head)}</h2>
    </div>
    <p className={TEXT}>{t(ids.text)}</p>
    <Points ids={ids.points} t={t} />
    <Md as="p" text={t(ids.foot)} className="text-[12.5px] leading-[18px] text-[#6b6678]" />
  </div>
);

/** Coming soon: A the therapist (a button), B the stress guide (its cover and a "notify me" tick). */
const SoonCard: FC<{ which: "A" | "B"; ids: CardIds; t: Text; act: Act }> = ({
  which,
  ids,
  t,
  act,
}) => {
  const [on, setOn] = useState(false);
  const toggle = () => {
    act({ kind: "soon", key: which, on: !on });
    setOn(!on);
  };
  if (which === "A")
    return (
      <div className={CARD}>
        <div className="flex items-center gap-3">
          <IconTile>
            <Svg size={15} stroke="currentColor" width={1.8}>
              <circle cx="9" cy="8" r="3.5" />
              <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.3A6.5 6.5 0 0 1 21.5 20" />
            </Svg>
          </IconTile>
          <h2 className={HEAD}>{t(ids.head)}</h2>
        </div>
        <p className={TEXT}>{t(ids.text)}</p>
        <button type="button" aria-pressed={on} onClick={toggle} className={BUTTON}>
          {on && (
            <Svg size={14} stroke="#fff" width={3}>
              {TICK}
            </Svg>
          )}
          {t(ids.button)}
        </button>
      </div>
    );
  // "Stress & Burnout guide · Coming soon · title · subtitle · what's in it": the cover's lines.
  const [series, soon, title, subtitle, ...inside] = t(ids.cover).split(" · ");
  return (
    <div className={CARD}>
      <h2 className={HEAD}>{t(ids.head)}</h2>
      <p className={TEXT}>{t(ids.text)}</p>
      <div className="flex flex-col gap-3.5 rounded-2xl border border-[#e9e6ee] bg-white p-3.5">
        <div className="flex items-center gap-3.5">
          {/* The guide's cover, drawn at 360 × 504 and shown at 64 × 90. */}
          <div aria-hidden className="relative h-[90px] w-16 flex-none overflow-hidden rounded">
            <div className="absolute left-0 top-0 flex h-[504px] w-[360px] origin-top-left scale-[0.17778] flex-col px-[30px] pb-[26px] pl-10 pt-7 opacity-65 [background:radial-gradient(circle_at_100%_0%,rgba(254,104,57,0.2)_0%,rgba(254,104,57,0)_42%),radial-gradient(circle_at_0%_100%,rgba(149,142,246,0.26)_0%,rgba(149,142,246,0)_48%),#fff]">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#bf66d9]">
                {series}
              </span>
              <span className="mt-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#6b6678]">
                {soon}
              </span>
              <span className="mt-auto font-serif text-[38px] font-medium leading-[43px] text-[#161021]">
                {title}
              </span>
              <span className="mt-3 text-[14px] leading-[21px] text-[#4a4558]">{subtitle}</span>
              <span className="mt-4 border-t border-[rgba(22,16,33,0.12)] pt-3 text-[11px] font-semibold text-[#4a4558]">
                {inside.join(" · ")}
              </span>
            </div>
            <span className="absolute -right-[17px] top-[9px] w-[62px] rotate-[40deg] bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)] py-0.5 text-center text-[6px] font-extrabold uppercase tracking-[0.06em] text-white">
              {t(ids.badge)}
            </span>
          </div>
          <Md as="p" text={t(ids.pitch)} className="text-[13px] leading-[19px] text-[#4a4558]" />
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 border-t border-[#efedf2] pt-3">
          <input type="checkbox" checked={on} onChange={toggle} className="peer sr-only" />
          <span
            aria-hidden
            className="flex h-5 w-5 flex-none items-center justify-center rounded-md border-[1.5px] border-[#6b5b95] bg-white text-transparent peer-checked:bg-[#6b5b95] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[#795fc8] peer-focus-visible:ring-offset-2"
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
      <h2 className={HEAD}>{t(ids.head)}</h2>
    </div>
    <p className={TEXT}>{t(ids.text)}</p>
    <button type="button" onClick={() => act({ kind: "explore" })} className={BUTTON}>
      {t(ids.button)}
    </button>
  </div>
);

const Card: FC<{ card: NextStepCard; t: Text; act: Act }> = ({ card, t, act }) => {
  if (card.kind === "guide") return <GuideCard guide={card.key} ids={card.ids} t={t} act={act} />;
  if (card.kind === "mira") return <MiraCard ids={card.ids} t={t} />;
  if (card.kind === "soon") return <SoonCard which={card.key} ids={card.ids} t={t} act={act} />;
  return <ExploreCard ids={card.ids} t={t} act={act} />;
};

/**
 * Story 14 (boards Report-Mia-14, Daniel-15, Clara-14): up to three cards, as gen.py picks them
 * (nextStepCards.ts). Every word is a C14 row of the Text Library.
 *
 * No card's button has a backend yet (buying a guide, hearing when the therapist matching or the
 * stress guide opens, exploring the other tests): each calls `onAction`, a no-op until the page
 * passes one.
 */
const NextStep: FC<ScreenProps & { onAction?: Act }> = ({ payload, onAction = nextStepAction }) => {
  const t: Text = (id) => (id ? s(payload, id) : "");
  const cards = nextStepCards(payload.report.shown, payload.report.fired, payload.hasPartner);
  return (
    <div className="flex flex-col gap-[22px] px-0.5 pb-2">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {t("C14-HEAD")}
      </h1>
      <p className="text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]">
        {t(`C14-INTRO-${cards.length}`)}
      </p>
      {/* role="list": Safari drops a list's role once its bullets are styled away. */}
      <ul role="list" className="-mx-2 flex flex-col gap-4">
        {cards.map((card) => (
          <li key={`${card.kind}-${card.key}`}>
            <Card card={card} t={t} act={onAction} />
          </li>
        ))}
      </ul>
    </div>
  );
};

export default NextStep;
