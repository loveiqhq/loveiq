import type { FC } from "react";

import { Md } from "../Md";
import { s, type ScreenProps } from "../types";
import { parts, Scale, StyleCards } from "./profile-parts";

const BODY = "text-[15px] leading-[23px] text-[#3f3a4d]";

/** The rarity line with its share in bold, "about 1 in 90 women" (generator: bold_number). */
const Rarity: FC<{ text: string }> = ({ text }) => {
  const m = /((?:only about |about )?\d+ in \d+ (?:women|men|people)(?: your age)?)/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {text.slice(0, m.index)}
      <strong className="font-bold text-[#161021]">{m[1]}</strong>
      {text.slice(m.index + m[0].length)}
    </>
  );
};

/**
 * Story 3, How your libido works (board Report-Mia-03-How-Desire-Works, generator p_ch3): the two
 * dials on their sliders, what they mean and how rare the mix is, how desire starts (the style
 * cards), what the research shows, and the tip. Chapter 3's texts are the engine's (ch3).
 */
const HowYourLibidoWorks: FC<ScreenProps> = ({ payload }) => {
  const { results, ch2, ch3 } = payload.report;
  const scale = parts(s(payload, "C02-LINES-SCALE"));
  return (
    <div className="flex flex-col gap-[26px]">
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {ch3.head}
      </h1>
      <figure className="flex flex-col gap-5">
        <ul className="flex flex-col gap-5">
          <Scale
            name={s(payload, "C02-SCALE-ON")}
            pct={results.pct.ACC!}
            band={results.band3.ACC!}
            labels={scale}
          />
          <Scale
            name={s(payload, "C02-SCALE-OFF")}
            pct={results.pct.BRK!}
            band={results.band3.BRK!}
            labels={scale}
          />
        </ul>
        {/* The dials' norm group, women or men of the reader's age group. */}
        <figcaption className="text-[12px] text-[#5f6675]">{ch2.norm_label}</figcaption>
      </figure>
      <p className={BODY}>{ch3.dial}</p>
      <p className={BODY}>
        <Rarity text={ch3.rarity} />
      </p>
      <p className={BODY}>{ch3.key}</p>
      <section className="flex flex-col gap-3">
        <h2 className="font-serif text-[20px] font-bold leading-6 tracking-[-0.01em] text-[#161021] [text-wrap:balance]">
          {s(payload, "C02-STYLE-HEAD")}
        </h2>
        <p className={BODY}>{ch3.style_line}</p>
        <StyleCards payload={payload} pad="px-3.5 pb-3 pt-3.5" />
      </section>
      <Md as="p" className={`${BODY} [&_strong]:font-extrabold`} text={ch3.expl} />
      <section className="flex flex-col gap-2 rounded-[20px] bg-[#f7f6f9] px-4 py-3.5">
        <h2 className="font-serif text-[18px] font-bold leading-[1.2] tracking-[-0.01em] text-[#161021] [text-wrap:balance]">
          {s(payload, "C03-RES-HEAD")}
        </h2>
        <ul className="flex flex-col gap-2">
          {ch3.research.map((t, i) => (
            <li
              key={i}
              className="flex items-baseline gap-2.5 text-[13.5px] leading-[1.5] text-[#3f3a4d]"
            >
              <span
                aria-hidden
                className="h-[5px] w-[5px] flex-none -translate-y-0.5 rounded-full bg-[#795fc8]"
              />
              {t}
            </li>
          ))}
        </ul>
      </section>
      <p className={BODY}>{ch3.pointer}</p>
      <p className="rounded-[18px] border-[1.5px] border-transparent px-4 py-3.5 font-serif text-[17px] italic leading-6 text-[#161021] [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]">
        {ch3.tip}
      </p>
    </div>
  );
};

export default HowYourLibidoWorks;
