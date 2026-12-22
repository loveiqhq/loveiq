import { useState, type FC } from "react";

/**
 * A switch that makes a promise ("notify me", the retake reminder): on at once, and back to where it
 * was, with `failed`, when it couldn't be stored, so the page never promises what we don't hold.
 * `set` answers whether it was stored.
 */
export function useSavedSwitch(save: (on: boolean) => void | Promise<boolean>) {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  const set = async (next: boolean): Promise<boolean> => {
    setOn(next);
    setFailed(false);
    const saved = (await save(next)) !== false;
    if (!saved) {
      setOn(!next);
      setFailed(true);
    }
    return saved;
  };
  return { on, failed, set };
}

export const NotSaved: FC = () => (
  <p role="alert" className="text-center text-[13px] leading-[19px] text-[#b42318]">
    That didn’t save. Check your connection and try again.
  </p>
);
