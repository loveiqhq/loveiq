"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { trackGuide } from "./track";

type ShareRate = {
  /** The stars given, 0 until the reader rates. */
  rating: number;
  rate: (stars: number) => void;
  shareOpen: boolean;
  toggleShare: () => void;
  closeShare: () => void;
  copied: boolean;
  copyLink: () => void;
  shared: (via: "whatsapp" | "email") => void;
  /**
   * This guide's address, as it's shared (read when the panel shows: it needs the window): the
   * second guide's own page is a buyer's, so its landing page goes out.
   */
  url: () => string;
};

const Ctx = createContext<ShareRate | null>(null);

/**
 * The guide's rating and sharing, shared by the parts that show them: the bar at the foot of
 * wider screens, and on phones the header's share button, the "Was this guide helpful?" section
 * and the share sheet. A closed panel gives focus back to the button that opened it; Escape
 * closes it. Counts a new rating ("rated", its stars) and each way of sharing ("shared": the
 * panel opened is "sheet").
 */
export function ShareRateProvider({ children }: { children: ReactNode }) {
  const [rating, setRating] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  /** The opener to give focus back to once the panel has gone. */
  const giveBack = useRef<HTMLElement | null>(null);

  const closeShare = useCallback(() => {
    setShareOpen(false);
    setCopied(false);
    giveBack.current = opener.current;
    opener.current = null;
  }, []);

  // Only once the panel has gone: until then the phone's sheet holds the page inert, and an
  // inert button takes no focus.
  useEffect(() => {
    if (shareOpen) return;
    giveBack.current?.focus();
    giveBack.current = null;
  }, [shareOpen]);

  useEffect(() => {
    if (!shareOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeShare();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shareOpen, closeShare]);

  const url = () => `${window.location.origin}${window.location.pathname.replace(/\/read$/, "")}`;
  const value: ShareRate = {
    rating,
    rate: (stars) => {
      if (stars === rating) return;
      setRating(stars);
      trackGuide("rated", String(stars));
    },
    shareOpen,
    toggleShare: () => {
      if (shareOpen) return closeShare();
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setShareOpen(true);
      setCopied(false);
      trackGuide("shared", "sheet");
    },
    closeShare,
    copied,
    // "Link copied" only once the browser has copied it.
    copyLink: () => {
      trackGuide("shared", "copy");
      void navigator.clipboard?.writeText(url()).then(
        () => setCopied(true),
        () => {}
      );
    },
    shared: (via) => trackGuide("shared", via),
    url,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useShareRate(): ShareRate {
  const value = useContext(Ctx);
  if (!value) throw new Error("useShareRate needs a ShareRateProvider");
  return value;
}
