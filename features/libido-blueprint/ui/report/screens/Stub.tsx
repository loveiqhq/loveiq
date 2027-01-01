import type { FC } from "react";

import type { ScreenProps } from "../types";

/** A screen not drawn yet: its chapter's name only. */
const Stub: FC<ScreenProps> = ({ screen }) => (
  <div className="flex flex-1 flex-col justify-center">
    <h1 className="font-serif text-[30px] font-semibold leading-[1.15] text-[#161021]">
      {screen.title}
    </h1>
  </div>
);

export default Stub;
