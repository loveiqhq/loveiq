"use client";

/**
 * The reason pages (boards Report-Mia-09-R1-D1, -10-R2-D7, -11-R3-D2; Report-Daniel-12-R4-D10 for
 * a safety reason), one per shown reason in the engine's order: the counter (two to four reasons,
 * never for D0), the reason's name, what happens, the AI paragraph once the payload carries one,
 * the meter, Mark's diagram on "Familiar, not faded", then What it is, Why it happens (Why it
 * matters for D0) and What helps with its product block. A safety reason's What helps sits on a
 * lilac card, with the doctor and no pointer to a product. Every word comes from the payload; the
 * three headings are the library's slot names, which have no rows of their own.
 */
import type { FC, ReactNode } from "react";

import { Md } from "../Md";
import { s, type ScreenProps } from "../types";
import { D7Diagram, Meter } from "./reason-parts";
import { Product } from "./reason-product";

const METER_IDS = ["C09-METER-LOW", "C09-METER-MED", "C09-METER-HIGH"];
const H2 =
  "font-serif text-[18px] font-bold leading-[21.6px] tracking-[-0.01em] text-[#161021] [text-wrap:balance]";
const TEXT = "text-[14px] leading-[1.55] text-[#3f3a4d]";
const PARA = "text-[15px] leading-[23px] text-[#3f3a4d] [text-wrap:pretty]";

/** A step of the board's timeline: the gradient dot, the line down to the next step, the content. */
const Step: FC<{ last?: boolean; children: ReactNode }> = ({ last = false, children }) => (
  <div className="flex gap-3.5">
    <span aria-hidden className="flex w-3.5 flex-none flex-col items-center">
      <span
        className={`h-3 w-3 rounded-full bg-gradient-to-br from-[#fe6839] via-[#bf66d9] to-[#958ef6] ${
          last ? "mt-[23px]" : "mt-[5px]"
        }`}
      />
      {!last && <span className="mt-1 w-0.5 flex-1 bg-[#e2d9f3]" />}
    </span>
    {children}
  </div>
);

const Reason: FC<ScreenProps> = ({ payload, screen, reasonIndex = 0, go }) => {
  const pages = payload.report.reason_pages;
  const page = pages[reasonIndex];
  if (!page) return null;
  const t = page.texts;
  // The AI paragraph is not in the payload yet; it will come as an optional string.
  const ai = (page as { ai?: unknown }).ai;
  const counter = pages.length > 1 && page.code !== "D0" ? s(payload, "C09-COUNT") : "";
  const at = page.meter === "High" ? 2 : 1;
  const why = [t.WHY, t.R1, t.R2].filter((x): x is string => !!x);

  return (
    <div className="flex flex-col gap-[22px] px-0.5">
      {counter && (
        <p className="-mb-3 text-[12px] font-bold uppercase leading-[14px] tracking-[0.8px] text-[#5f6675]">
          {counter.replace("{n}", String(reasonIndex + 1)).replace("{total}", String(pages.length))}
        </p>
      )}
      <h1 className="font-serif text-[24px] font-semibold leading-[1.18] tracking-[-0.3px] text-[#161021] [text-wrap:balance]">
        {page.name}
      </h1>
      <Md as="p" text={t.WH ?? ""} className={PARA} />
      {typeof ai === "string" && ai.trim() && <Md as="p" text={ai} className={PARA} />}
      {page.meter && t.MTR && !/^None\b/.test(t.MTR) && (
        <Meter
          label={t.MTR}
          at={at}
          words={METER_IDS.map((id, k) => s(payload, id) || (k === at ? page.meter! : ""))}
        />
      )}
      {t.DIAG && (
        <D7Diagram
          title={t.DIAG}
          curve={t.MTR ?? ""}
          axis={s(payload, "C09-D7-DIAG-AXIS")}
          captions={[1, 2, 3, 4].map((k) => s(payload, `C09-D7-DIAG-CAP${k}`))}
          button={s(payload, "C09-D7-DIAG-BTN")}
          screenKey={screen.key}
        />
      )}
      <div className="flex flex-col">
        <Step>
          <div className="flex min-w-0 flex-col gap-2.5 pb-[22px]">
            <h2 className={H2}>What it is</h2>
            <Md as="p" text={t.WI ?? ""} className={TEXT} />
          </div>
        </Step>
        <Step>
          <div className="flex min-w-0 flex-col gap-2.5 pb-[22px]">
            <h2 className={H2}>{page.code === "D0" ? "Why it matters" : "Why it happens"}</h2>
            <ul role="list" className="flex flex-col gap-2.5">
              {why.map((x, k) => (
                <li key={k} className="flex items-baseline gap-2.5">
                  <span
                    aria-hidden
                    className="h-[5px] w-[5px] flex-none -translate-y-0.5 rounded-full bg-[#795fc8]"
                  />
                  <Md text={x} className={TEXT} />
                </li>
              ))}
            </ul>
          </div>
        </Step>
        <Step last>
          <div
            className={`flex min-w-0 flex-1 flex-col gap-2.5 rounded-[20px] border px-[18px] pb-5 pt-[18px] shadow-[0_6px_18px_rgba(22,16,33,0.05)] ${
              page.safety ? "border-[#e2d9f3] bg-[#faf7ff]" : "border-[#ece8f1] bg-white"
            }`}
          >
            <h2 className={H2}>What helps</h2>
            <Md
              as="p"
              text={t.NUDGE ?? ""}
              className="text-[14px] font-semibold leading-[1.55] text-[#161021]"
            />
            <Md as="p" text={t.HR ?? ""} className={TEXT} />
            <Product payload={payload} screen={screen} go={go} page={page} />
          </div>
        </Step>
      </div>
    </div>
  );
};

export default Reason;
