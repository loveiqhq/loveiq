import type { FC } from "react";

import type { ScreenProps } from "../types";
import { Tiles } from "./Tiles";

/** Story 8 (board Report-Mia-08-Turn-Offs): chapter 8's tiles, what turns the reader off. */
const TurnOffs: FC<ScreenProps> = (props) => <Tiles {...props} ch="ch8" />;

export default TurnOffs;
