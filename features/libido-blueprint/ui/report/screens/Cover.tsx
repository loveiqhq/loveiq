import type { FC } from "react";

import { GradientText } from "@features/survey/ui/sheets/parts";

import { s, type ScreenProps } from "../types";

/** Story 1 (board Report-Mia-01): the title and the cover's subtitle (C01-SUB). */
const Cover: FC<ScreenProps> = ({ payload }) => (
  <div className="flex flex-1 flex-col justify-center gap-5 px-0.5">
    <h1 className="font-serif text-[40px] font-semibold leading-[1.12] tracking-[-0.02em] text-[#161021] [text-wrap:balance]">
      How your libido <GradientText>works</GradientText>
    </h1>
    <p className="text-[18px] leading-[28px] text-[#3f3a4d] [text-wrap:pretty]">
      {s(payload, "C01-SUB")}
    </p>
  </div>
);

export default Cover;
