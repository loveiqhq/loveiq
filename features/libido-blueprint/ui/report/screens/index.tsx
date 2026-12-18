import type { FC } from "react";

import type { ScreenProps } from "../types";
import Cover from "./Cover";
import HowYourLibidoWorks from "./HowYourLibidoWorks";
import InTheWay from "./InTheWay";
import Locked from "./Locked";
import NextStep from "./NextStep";
import Profile from "./Profile";
import Reason from "./Reason";
import Sources from "./Sources";
import StopWorrying from "./StopWorrying";
import Teaser from "./Teaser";
import Track from "./Track";
import TurnOffs from "./TurnOffs";
import TurnOns from "./TurnOns";
import Unlock from "./Unlock";
import WhereYourDesireGoes from "./WhereYourDesireGoes";

/** The screen for this story, locked or drawn; every reason page shares one. */
export const ReportScreenView: FC<ScreenProps> = (p) => {
  if (p.screen.locked) return <Locked {...p} />;
  if (p.screen.key.startsWith("reason_")) return <Reason {...p} />;
  switch (p.screen.key) {
    case "cover":
      return <Cover {...p} />;
    case "profile":
      return <Profile {...p} />;
    case "how":
      return <HowYourLibidoWorks {...p} />;
    case "where":
      return <WhereYourDesireGoes {...p} />;
    case "teaser":
      return <Teaser {...p} />;
    case "unlock":
      return <Unlock {...p} />;
    case "turn_ons":
      return <TurnOns {...p} />;
    case "turn_offs":
      return <TurnOffs {...p} />;
    case "stop_worrying":
      return <StopWorrying {...p} />;
    case "in_the_way":
      return <InTheWay {...p} />;
    case "next_step":
      return <NextStep {...p} />;
    case "track":
      return <Track {...p} />;
    case "sources":
      return <Sources {...p} />;
    default:
      return null;
  }
};
