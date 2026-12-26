import type { FC } from "react";

import type { ScreenProps } from "../types";
import { Tiles } from "./Tiles";

/** Story 7 (board Report-Mia-07-Turn-Ons): chapter 7's tiles, what turns the reader on. */
const TurnOns: FC<ScreenProps> = (props) => <Tiles {...props} ch="ch7" />;

export default TurnOns;
