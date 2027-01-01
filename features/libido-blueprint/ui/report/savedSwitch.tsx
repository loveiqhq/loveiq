import { useRef, useState, type FC } from "react";

/**
 * A switch that makes a promise ("notify me", the retake reminder): on at once, and back to where it
 * was, with `failed`, when it couldn't be stored, so the page never promises what we don't hold.
 * `held` is what we hold as it is drawn. One save at a time: a tap before the last one's answer does
 * nothing. `set` answers whether it was stored.
 */
export function useSavedSwitch(held: boolean, save: (on: boolean) => void | Promise<boolean>) {
  const [on, setOn] = useState(held);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const set = async (next: boolean): Promise<boolean> => {
    if (saving.current) return false;
    saving.current = true;
    setOn(next);
    setFailed(false);
    const saved = (await save(next)) !== false;
    saving.current = false;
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
