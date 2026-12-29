/**
 * The body confidence guide's recurring looks, as Mark's board "MVP v2" draws them (2 Dec 2026).
 * Colours that equal one of Mira's tokens use it (`ap-ink` #161021, `ap-body` #3f3a4d…); the
 * guide pins Mira's light theme (GuideRoot), as the board's tints are drawn for white.
 */

/** The brand gradient, and text painted with it ("more body confidence", "Almost half"). */
export const GRAD = "bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)]";
export const GRAD_TEXT = `${GRAD} bg-clip-text text-transparent`;

/**
 * The gradient of a button with white words or a white icon, a little darker than the board's, so
 * white reads at 4.5:1 on each colour, as on the landing page's buttons (Mark, 5 Dec 2026): the
 * board's #fe6839, #bf66d9 and #958ef6 give 2.9, 3.4 and 2.8. Each keeps its hue and goes only as
 * dark as it must (OKLCH lightness). Words in the gradient (GRAD_TEXT) keep the board's colours.
 */
export const GRAD_BUTTON = "bg-[linear-gradient(135deg,#d54203_0%,#a950c2_43%,#7268cd_100%)]";

/**
 * A section heading (Lora 44px, 30px from 720px down as the board’s .h2), and its gradient
 * second line.
 */
export const H2_BASE =
  "m-0 font-serif font-medium leading-[1.18] tracking-[-0.01em] text-ap-ink text-balance max-[720px]:text-[30px]";
export const H2 = `${H2_BASE} text-[44px]`;
export const H2_LINE = `m-0 font-serif font-semibold text-[30px] leading-[1.25] ${GRAD_TEXT}`;

/** A part's heading and its running text. */
export const H3 = "m-0 font-serif font-medium text-[28px] leading-[1.25] text-ap-ink text-balance";
export const BODY = "m-0 text-[16px] leading-[1.75] text-ap-body";

/** A part's 20px line icons. */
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

/** The three stages' colours: dot (bars, active dots), ink (titles, icons) and tint (bands). */
export const STAGE_DOT = ["#fe6839", "#bf66d9", "#958ef6"] as const;
export const STAGE_INK = ["#b4532a", "#7a4f9a", "#5a5fb8"] as const;
export const STAGE_BG = ["#fff1ea", "#f3ecff", "#eef0fe"] as const;

/** A card's soft purple shadow. */
export const CARD_SHADOW = "shadow-[0_22px_54px_-20px_rgba(103,60,120,0.3)]";

/**
 * A text link as the board draws it: the browser's underline, in #561dbd, #4000b6 on hover.
 * (Tailwind's base takes both off every link, so they're set on the link itself.)
 */
export const LINK = "text-ap-link underline hover:text-ap-violet";

/** A small uppercase tag ("Start here", "Body image"); its colours come with it. */
export const TAG =
  "py-[3px] px-[10px] rounded-full text-[11px] font-bold tracking-[.08em] uppercase";

/** Round arrow buttons (prev / next) and the ink pill. */
export const ROUND_BTN =
  "inline-flex items-center justify-center rounded-full border border-[#1610212e] bg-white";
export const INK_PILL =
  "inline-flex items-center gap-[10px] min-h-[48px] py-[12px] px-[24px] rounded-full border-0 bg-ap-ink text-white font-bold text-[15px]";
