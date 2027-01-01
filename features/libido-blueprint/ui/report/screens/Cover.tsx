import type { FC } from "react";

import { s, type ScreenProps } from "../types";

/** Story 1 (board Report-Mia-01): the title and the cover's subtitle (C01-SUB). */
const Cover: FC<ScreenProps> = ({ payload }) => (
  <div className="flex flex-1 flex-col justify-center gap-5">
    <h1 className="font-serif text-[40px] font-semibold leading-[1.12] tracking-[-0.02em] text-[#161021] [text-wrap:balance]">
      How your libido{" "}
      <span className="bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)] bg-clip-text text-transparent">
        works
      </span>
    </h1>
    <p className="text-[18px] leading-[28px] text-[#3f3a4d] [text-wrap:pretty]">
      {s(payload, "C01-SUB")}
    </p>
  </div>
);

export default Cover;
