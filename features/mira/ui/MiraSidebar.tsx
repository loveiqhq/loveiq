"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { NavEvent, NavPlace, NavSurface } from "@features/mira/server/config";
import { MVP_ONLY } from "@features/mira/server/config";
import { Wordmark } from "./MiraShell";
import { ConfirmDelete, SIGN_UP_BUTTON } from "./kit";
import { Modal } from "./SupportPanel";
import { miraApi } from "./api";
import type { FoundMessage } from "@features/mira/server/store";
import { sidebarCookie } from "./prefs";

/**
 * Mira's sidebar (29 Nov 2026), the way ChatGPT and Claude taught people to read one, in Mira's
 * own look: New chat first, then every place in Mira with its icon (Home was a lone pill on the
 * chat, and nothing said what was behind it), then "Your chats", and the account at the foot. One
 * sidebar on every signed-in page, chat or not, so it never changes under the person. Wide
 * screens show it as a column that closes to a rail of icons (kept per browser in a cookie, so the
 * first HTML already has it); phones open it as a menu from the chat's header (MiraMenu).
 *
 * The chats come with the page: app/mira/layout.tsx reads them once (MiraNavRoot), so the list is
 * there from the first paint, and the chat page keeps it current as chats start, move and go.
 */

export type MiraPage =
  | "home"
  | "chats"
  | "coaches"
  | "assessments"
  | "goals"
  | "journal"
  | "recordings"
  | "guide"
  | "settings"
  | "feedback";

type Page = { href: string; label: string; key: MiraPage; icon: ReactNode; short?: string };

/**
 * Every signed-in page, in the menu's order: `label` in the sidebar and in More. A page with a
 * `short` name has its place on the phone's bottom bar (round-2 decision 8); the rest are in the
 * bar's More sheet.
 */
const ALL_PAGES: Page[] = [
  {
    href: "/mira/home",
    label: "Home",
    short: "Home",
    key: "home",
    icon: <path d="M4 10.2 12 4l8 6.2V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  },
  {
    href: "/mira",
    label: "Chat with Mira",
    short: "Chat",
    key: "chats",
    icon: <path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4.5 19.5l1.2-4.1A7.5 7.5 0 1 1 20 11.5z" />,
  },
  {
    href: "/mira/journal",
    label: "Daily journal",
    short: "Journal",
    key: "journal",
    icon: (
      <>
        <rect x="4.5" y="3.5" width="15" height="17" rx="1.5" />
        <path d="M8.5 3.5v17M12 8h4M12 11.5h4" />
      </>
    ),
  },
  {
    href: "/mira/goals",
    label: "Challenges & goals",
    short: "Goals",
    key: "goals",
    icon: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="12" cy="12" r="4.5" />
        <circle cx="12" cy="12" r="1" fill="currentColor" />
      </>
    ),
  },
  {
    href: "/mira/assessments",
    label: "Assessments",
    key: "assessments",
    icon: (
      <>
        <path d="M9 4.5H7.5A1.5 1.5 0 0 0 6 6v13.5A1.5 1.5 0 0 0 7.5 21h9a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H15" />
        <rect x="9" y="3" width="6" height="3" rx="1" />
        <path d="m9.5 13.5 2 2 3.5-4" />
      </>
    ),
  },
  {
    href: "/mira/recordings",
    label: "Voice sessions",
    key: "recordings",
    icon: <path d="M3.5 10.5v3M7.5 7v10M12 4v16M16.5 8v8M20.5 10.5v3" />,
  },
  {
    href: "/mira/coaches",
    label: "Coaches",
    key: "coaches",
    icon: (
      <>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M3 20a6 6 0 0 1 12 0M16 4.6a3.5 3.5 0 0 1 0 6.8M17 14.3a6 6 0 0 1 4 5.7" />
      </>
    ),
  },
  // NEXT_PUBLIC_MIRA_GUIDE_URL can point the guide elsewhere (inlined at build time).
  {
    href: process.env.NEXT_PUBLIC_MIRA_GUIDE_URL || "/mira/guide",
    label: "Guide",
    key: "guide",
    icon: (
      <path d="M12 6.5C10.5 5 8.3 4.5 4 4.5v14c4.3 0 6.5.5 8 2 1.5-1.5 3.7-2 8-2v-14c-4.3 0-6.5.5-8 2zM12 6.5v14" />
    ),
  },
  {
    href: "/mira/settings",
    label: "Settings",
    key: "settings",
    icon: (
      <>
        <path d="M10.22 4.82 10.42 2.53h3.16l.2 2.29a7.4 7.4 0 0 1 2.04.84l1.76-1.47 2.23 2.23-1.47 1.76a7.4 7.4 0 0 1 .84 2.04l2.29.2v3.16l-2.29.2a7.4 7.4 0 0 1-.84 2.04l1.47 1.76-2.23 2.23-1.76-1.47a7.4 7.4 0 0 1-2.04.84l-.2 2.29h-3.16l-.2-2.29a7.4 7.4 0 0 1-2.04-.84l-1.76 1.47-2.23-2.23 1.47-1.76a7.4 7.4 0 0 1-.84-2.04l-2.29-.2v-3.16l2.29-.2a7.4 7.4 0 0 1 .84-2.04L4.19 6.42l2.23-2.23 1.76 1.47a7.4 7.4 0 0 1 2.04-.84z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
  },
];

/** The MVP (config.ts MVP_ONLY): the chat and Settings only, the rest hidden until Marcus approves it. */
export const PAGES = MVP_ONLY
  ? ALL_PAGES.filter((p) => p.key === "chats" || p.key === "settings")
  : ALL_PAGES;

/** The sidebar's places: every page but the chat (New chat and the list are the chat's way in)
 * and Settings (the account at the foot leads there, as in ChatGPT and Claude). */
const PLACES = PAGES.filter((p) => p.key !== "chats" && p.key !== "settings");
const SETTINGS = PAGES.find((p) => p.key === "settings")!;

/** One stroke, like the chat's icons. */
export function Icon({ children, size = 22 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

/** A window with a panel on its left: open or close the sidebar (Apple's sidebar.left). */
export const SIDEBAR_GLYPH = (
  <>
    <rect x="3" y="4.5" width="18" height="15" rx="3" />
    <path d="M9.5 4.5v15" />
  </>
);
const NEW_CHAT_GLYPH = (
  <>
    <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.4 2.6a1 1 0 0 1 3 3l-9 9a2 2 0 0 1-.85.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.85z" />
  </>
);
const SUPPORT_GLYPH = (
  <>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="3.5" />
    <path d="m6 6 3.5 3.5M14.5 14.5 18 18M14.5 9.5 18 6M6 18l3.5-3.5" />
  </>
);
const CLOSE_GLYPH = <path d="M6 6l12 12M18 6 6 18" />;
const SEARCH_GLYPH = (
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </>
);
const MORE_GLYPH = (
  <>
    <circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </>
);
/** Phones: the two lines people know from ChatGPT and Claude for "the menu". */
const MENU_GLYPH = <path d="M4 8.5h16M4 15.5h11" />;

export type ChatSummary = { id: string; title: string; updated_at: string };

type Nav = {
  /** The account's chats, newest first. Null signed out, or when the read failed (`failed`). */
  chats: ChatSummary[] | null;
  failed: boolean;
  /** "Remember our conversations": off, Mira keeps no chat, and the empty list says so. */
  remember: boolean;
  name: string | null;
  email: string | null;
  /** Wide screens: the sidebar closed to its rail. */
  closed: boolean;
  /** A change to the list as it stands (a new chat, one moved or gone); none while it is unknown. */
  setChats: (next: (chats: ChatSummary[]) => ChatSummary[]) => void;
  /** A whole list just read (the chat's own read of the account), or emptied: it replaces this one. */
  resetChats: (chats: ChatSummary[]) => void;
  /** A new name saved in Settings: the account row shows it at once, no reload. */
  rename: (name: string | null) => void;
  reload: () => Promise<void>;
  setClosed: (closed: boolean) => void;
  /** Pinned chats (their ids), kept in this browser (29 Nov 2026), first in the list. */
  pins: ReadonlySet<string>;
  togglePin: (id: string) => void;
  /** The person's time zone and when the page was drawn: the list's date groups, the same on the server and in the browser. */
  timeZone: string | null;
  now: number;
};

const PINS_KEY = "mira.pins.v1";

/**
 * The list in groups (29 Nov 2026), the way ChatGPT and Claude group theirs: pinned chats first,
 * then Today, Yesterday, the previous 7 and 30 days, then by month, in the person's own time zone
 * as of the page's drawing (`now`), so the server and the browser draw the same.
 */
export function groupChats(
  chats: readonly ChatSummary[],
  pins: ReadonlySet<string>,
  now: number,
  timeZone: string | null
): Array<{ label: string; chats: ChatSummary[] }> {
  let zone = timeZone ?? "UTC";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
  } catch {
    zone = "UTC";
  }
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const month = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    month: "long",
    year: "numeric",
  });
  const today = Date.parse(day.format(now));
  const labelOf = (c: ChatSummary) => {
    if (pins.has(c.id)) return "Pinned";
    const at = Date.parse(c.updated_at);
    if (Number.isNaN(at)) return "Earlier";
    const days = Math.round((today - Date.parse(day.format(at))) / 86_400_000);
    if (days <= 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days <= 7) return "Previous 7 days";
    if (days <= 30) return "Previous 30 days";
    return month.format(at);
  };
  const groups: Array<{ label: string; chats: ChatSummary[] }> = [];
  const pinned = chats.filter((c) => pins.has(c.id));
  if (pinned.length) groups.push({ label: "Pinned", chats: pinned });
  for (const c of chats) {
    if (pins.has(c.id)) continue;
    const label = labelOf(c);
    const last = groups.at(-1);
    if (last && last.label === label) last.chats.push(c);
    else groups.push({ label, chats: [c] });
  }
  return groups;
}

const NavContext = createContext<Nav | null>(null);

/** The sidebar's state, from app/mira/layout.tsx; null outside it (a test rendering one page). */
export const useMiraNav = () => useContext(NavContext);

/**
 * The account's chats and the sidebar's state for every Mira page, read by the layout. A server
 * render (a refresh, a sign-in or sign-out) brings its own list, which replaces the one here; in
 * between, the chat page keeps it current.
 */
export function MiraNavRoot({
  chats = null,
  failed = false,
  remember = true,
  name = null,
  email = null,
  closed = false,
  timeZone = null,
  now,
  children,
}: {
  chats?: ChatSummary[] | null;
  failed?: boolean;
  remember?: boolean;
  name?: string | null;
  email?: string | null;
  closed?: boolean;
  /** The person's time zone (their profile's), for the list's date groups. */
  timeZone?: string | null;
  /** When the server drew the page (ms), so the browser groups the list the same. */
  now?: number;
  children: ReactNode;
}) {
  const [drawnAt] = useState(() => now ?? Date.now());
  const [pins, setPins] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(PINS_KEY) ?? "[]");
      if (Array.isArray(kept)) {
        // This browser's own pins, read once it is the browser drawing (none on the server).
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPins(new Set(kept.filter((x): x is string => typeof x === "string")));
      }
    } catch {
      // None kept, or storage closed (a private window): no pins.
    }
  }, []);
  const togglePin = useCallback((id: string) => {
    setPins((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(PINS_KEY, JSON.stringify([...next]));
      } catch {
        // A private window: the pin holds for this page view.
      }
      return next;
    });
  }, []);
  const [list, setList] = useState(chats);
  const [readFailed, setFailed] = useState(failed);
  const [isClosed, setIsClosed] = useState(closed);
  const [shownName, setShownName] = useState(name);
  const [givenName, setGivenName] = useState(name);
  if (givenName !== name) {
    setGivenName(name);
    setShownName(name);
  }
  // A new server render's list wins over the one kept here (React's "adjust state on a prop
  // change", without an effect's extra frame).
  const [given, setGiven] = useState(chats);
  if (given !== chats) {
    setGiven(chats);
    setList(chats);
    setFailed(failed);
  }

  // An update never invents a list: a read that failed stays said, with its Try again, rather than
  // a lone new chat looking like the others were deleted.
  const setChats = useCallback((next: (chats: ChatSummary[]) => ChatSummary[]) => {
    setList((c) => (c === null ? c : next(c)));
  }, []);
  const resetChats = useCallback((chats: ChatSummary[]) => {
    setList(chats);
    setFailed(false);
  }, []);

  const reload = useCallback(async () => {
    const r = await miraApi<{ chats?: ChatSummary[] }>("/api/mira/me");
    if (r.ok && Array.isArray(r.data.chats)) {
      setList(r.data.chats);
      setFailed(false);
    } else if (r.signedOut) {
      // The page says it once (SignedOutNotice); the list has nothing more to offer.
      setList(null);
      setFailed(false);
    } else setFailed(true);
  }, []);

  const setClosed = useCallback((next: boolean) => {
    setIsClosed(next);
    try {
      document.cookie = sidebarCookie(next, window.location.protocol === "https:");
    } catch {
      // Cookies blocked: it holds for this page view.
    }
  }, []);

  const value = useMemo(
    () => ({
      chats: list,
      failed: readFailed,
      remember,
      name: shownName,
      email,
      closed: isClosed,
      setChats,
      resetChats,
      rename: setShownName,
      reload,
      setClosed,
      pins,
      togglePin,
      timeZone,
      now: drawnAt,
    }),
    [
      pins,
      togglePin,
      timeZone,
      drawnAt,
      list,
      readFailed,
      remember,
      shownName,
      email,
      isClosed,
      setChats,
      resetChats,
      reload,
      setClosed,
    ]
  );
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

/** A page rendered on its own (a test) brings its own state; under the layout, the layout's. */
export function WithMiraNav({ children }: { children: ReactNode }) {
  return useMiraNav() ? <>{children}</> : <MiraNavRoot>{children}</MiraNavRoot>;
}

/** A KPI moment of the sidebar or the menu (AP › Mira › Menu): ids only. Kept alive as a chat
 * link loads its page. */
function navEvent(name: NavEvent, extra: { place?: NavPlace; surface?: NavSurface } = {}) {
  void miraApi("/api/mira/event", { body: { type: "nav", name, ...extra }, keepalive: true });
}

const RING =
  "outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ap-purple";
/** A row of the sidebar: one height, one radius, one hover, everywhere in it. */
const ROW = `group/row flex h-11 w-full min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-[10px] px-[10px] text-left text-[15px] transition-[background-color,color] duration-150 lg:h-9 lg:text-[14px] ${RING}`;
const tone = (on: boolean) =>
  on
    ? "bg-ap-ink/[0.07] font-semibold text-ap-ink"
    : "text-ap-body hover:bg-ap-ink/[0.05] hover:text-ap-ink active:bg-ap-ink/[0.08]";
/** A row's words fade as the rail closes (nothing is seen squeezed) and come back after it opens. */
const LABEL =
  "min-w-0 flex-1 truncate transition-opacity duration-150 group-data-[closed=true]/side:opacity-0 group-data-[closed=false]/side:delay-100 motion-reduce:transition-none";
const ICON_BUTTON = `inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-ap-muted transition-colors duration-150 hover:bg-ap-ink/[0.06] hover:text-ap-ink active:bg-ap-ink/[0.09] ${RING}`;

type SidebarProps = {
  /** The page shown (none for a page outside the menu: not found, an error). */
  active?: MiraPage;
  /** The chat on screen, marked in the list. */
  chatId?: string | null;
  /** On the chat itself: its own New chat (it keeps what the page holds). Elsewhere a link. */
  onNewChat?: () => void;
  /** A reply on its way, a voice session or the sign-up card: New chat waits. */
  newChatBusy?: boolean;
  onSupport: () => void;
  /** On the chat page: a chat picked in the list opens in place, with no page load. */
  onOpenChat?: (id: string) => void;
  /** A chat deleted from the list (its ⋯): the chat page starts afresh when it was the open one. */
  onChatDeleted?: (id: string) => void;
  /** The account, where the page knows it better than the layout (Home's own read). */
  name?: string | null;
  email?: string | null;
  /**
   * Signed out (Eman, LoveIQ Sync 30 Nov 2026, agreed: "push the whole section, and when people
   * try to click it, they must sign in"): the same sidebar, with search and the chats behind a
   * free account.
   */
  guest?: boolean;
};

/**
 * Wide screens (lg): the sidebar as a column, sticky beside the page, closing to a rail of icons.
 * Hidden on smaller screens, where the bottom bar (signed-in pages) or the menu (the chat) leads.
 */
export function MiraSidebar(props: SidebarProps) {
  const nav = useMiraNav();
  if (!nav) return null;
  const { closed } = nav;
  const toggle = () => {
    nav.setClosed(!closed);
    navEvent(closed ? "sidebar_opened" : "sidebar_closed");
  };
  return (
    <div
      data-closed={closed}
      className="group/side sticky top-0 z-20 hidden h-dvh w-[272px] shrink-0 flex-col overflow-hidden border-r border-ap-line bg-ap-ground data-[closed=true]:w-16 lg:flex"
    >
      <div className="flex h-[76px] shrink-0 items-center gap-1 px-3">
        <div
          inert={closed}
          className="min-w-0 flex-1 overflow-hidden pl-[10px] transition-opacity duration-150 group-data-[closed=true]/side:opacity-0 motion-reduce:transition-none"
        >
          <Wordmark home />
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-label={closed ? "Open sidebar" : "Close sidebar"}
          title={closed ? "Open sidebar" : "Close sidebar"}
          className={ICON_BUTTON}
        >
          <Icon size={20}>{SIDEBAR_GLYPH}</Icon>
        </button>
      </div>
      <SidebarBody {...props} closed={closed} surface="sidebar" />
    </div>
  );
}

/**
 * Phones and tablets, on the chat: the sidebar as a menu sliding in from the left over a dimmed
 * page (Modal: focus inside, Escape and the dim close it, focus back to the button that opened
 * it). It goes the moment a place or a chat is chosen, and if the window grows into the column.
 */
export function MiraMenu({ onClose, ...props }: SidebarProps & { onClose: () => void }) {
  const [shown, setShown] = useState(false);
  const leaving = useRef(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  // `then`: what follows once the menu has gone (the support lines open only then, so the menu's
  // closing never hands the focus back over them).
  const close = useCallback(
    (then?: () => void) => {
      if (leaving.current) return;
      leaving.current = true;
      setShown(false);
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      window.setTimeout(
        () => {
          onClose();
          then?.();
        },
        still ? 0 : 200
      );
    },
    [onClose]
  );
  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 1024px)");
    if (!wide) return;
    const grown = () => wide.matches && onClose();
    wide.addEventListener("change", grown);
    return () => wide.removeEventListener("change", grown);
  }, [onClose]);
  return (
    <Modal
      label="Menu"
      onClose={() => close()}
      className="m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-ap-ink backdrop:bg-transparent"
    >
      <div
        aria-hidden="true"
        data-shown={shown}
        onClick={() => close()}
        className="absolute inset-0 bg-[rgb(22_16_33/0.32)] opacity-0 transition-opacity duration-300 data-[shown=false]:duration-200 data-[shown=true]:opacity-100 motion-reduce:transition-none"
      />
      <div
        data-shown={shown}
        data-closed="false"
        data-autofocus
        tabIndex={-1}
        className="group/side absolute inset-y-0 left-0 flex outline-none w-[min(86vw,320px)] -translate-x-full flex-col bg-ap-ground pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] shadow-[0_24px_60px_-20px_rgba(22,16,33,0.45)] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] data-[shown=false]:duration-200 data-[shown=false]:ease-[cubic-bezier(0.4,0,1,1)] data-[shown=true]:translate-x-0 motion-reduce:transition-none"
      >
        <div className="flex h-[64px] shrink-0 items-center gap-1 px-3">
          <div className="min-w-0 flex-1 pl-[10px]" onClick={() => close()}>
            <Wordmark home />
          </div>
          <button
            type="button"
            onClick={() => close()}
            aria-label="Close menu"
            className={ICON_BUTTON}
          >
            <Icon size={20}>{CLOSE_GLYPH}</Icon>
          </button>
        </div>
        <SidebarBody
          {...props}
          onSupport={() => close(props.onSupport)}
          surface="menu"
          onNavigate={() => close()}
        />
      </div>
    </Modal>
  );
}

/** The phone header's way into the menu. */
export function MenuButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label="Open menu"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => {
        onOpen();
        navEvent("menu_opened");
      }}
      // 44 pt, Apple's touch target, as the first thing a thumb reaches for on the chat.
      className={`${ICON_BUTTON} -ml-2 h-11 w-11 text-ap-body`}
    >
      <Icon size={22}>{MENU_GLYPH}</Icon>
    </button>
  );
}

function RowIcon({ on = false, children }: { on?: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 shrink-0 items-center justify-center ${on ? "text-ap-ink" : "text-ap-muted group-hover/row:text-ap-ink"}`}
    >
      <Icon size={20}>{children}</Icon>
    </span>
  );
}

function SidebarBody({
  active,
  chatId = null,
  onNewChat,
  newChatBusy = false,
  onSupport,
  onOpenChat,
  onChatDeleted,
  name,
  email,
  guest = false,
  closed = false,
  surface,
  onNavigate,
}: SidebarProps & { closed?: boolean; surface: NavSurface; onNavigate?: () => void }) {
  const nav = useMiraNav();
  const heading = useId();
  const [retrying, setRetrying] = useState(false);
  const [searching, setSearching] = useState(false);
  // Signed out: what was tried that needs an account (Search chats, or Your chats).
  const [locked, setLocked] = useState<null | "search" | "chats">(null);
  // ⌘K or Ctrl+K opens Search chats on wide screens, as in ChatGPT and Claude.
  useEffect(() => {
    if (surface !== "sidebar") return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key !== "k" && e.key !== "K") return;
      e.preventDefault();
      if (guest) {
        setLocked("search");
        navEvent("locked_opened", { surface });
        return;
      }
      setSearching(true);
      navEvent("search_opened", { surface });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [surface, guest]);
  if (!nav) return null;
  const who = name ?? nav.name;
  const mail = email ?? nav.email;
  const initial = (who || mail || "?").trim().charAt(0).toUpperCase();
  const tip = (label: string) => (closed ? label : undefined);

  const newChatRow = (
    <>
      <RowIcon on>{NEW_CHAT_GLYPH}</RowIcon>
      <span className={LABEL}>New chat</span>
    </>
  );
  const newChatClass = `${ROW} font-semibold text-ap-ink hover:bg-ap-ink/[0.05] active:bg-ap-ink/[0.08] aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;

  return (
    <>
      <nav aria-label="Mira" className="shrink-0 px-3">
        <ul className="flex flex-col gap-0.5">
          <li>
            {onNewChat ? (
              <button
                type="button"
                aria-disabled={newChatBusy || undefined}
                title={tip("New chat")}
                onClick={() => {
                  if (newChatBusy) return;
                  navEvent("new_chat", { surface });
                  onNavigate?.();
                  onNewChat();
                }}
                className={newChatClass}
              >
                {newChatRow}
              </button>
            ) : (
              <Link
                href="/mira"
                prefetch={false}
                title={tip("New chat")}
                onClick={() => {
                  navEvent("new_chat", { surface });
                  onNavigate?.();
                }}
                className={newChatClass}
              >
                {newChatRow}
              </Link>
            )}
          </li>
          <li>
            <button
              type="button"
              title={tip("Search chats")}
              aria-haspopup="dialog"
              aria-keyshortcuts={surface === "sidebar" ? "Meta+K Control+K" : undefined}
              onClick={() => {
                if (guest) {
                  setLocked("search");
                  navEvent("locked_opened", { surface });
                  return;
                }
                setSearching(true);
                navEvent("search_opened", { surface });
              }}
              className={`${ROW} ${tone(false)}`}
            >
              <RowIcon>{SEARCH_GLYPH}</RowIcon>
              <span className={LABEL}>Search chats</span>
            </button>
          </li>
          {PLACES.map((p, i) => {
            const on = p.key === active;
            return (
              <li key={p.key} className={i === 0 ? "mt-2" : undefined}>
                <Link
                  href={p.href}
                  prefetch={false}
                  aria-current={on ? "page" : undefined}
                  title={tip(p.label)}
                  onClick={() => {
                    if (!on) navEvent("place_opened", { place: p.key as NavPlace, surface });
                    onNavigate?.();
                  }}
                  className={`${ROW} ${tone(on)}`}
                >
                  <RowIcon on={on}>{p.icon}</RowIcon>
                  <span className={LABEL}>{p.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* The rail has no room for words: the list waits until the sidebar opens again. */}
      <nav
        aria-labelledby={heading}
        className="mt-6 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 [scrollbar-color:rgb(var(--ap-mist))_transparent] [scrollbar-width:thin] group-data-[closed=true]/side:invisible"
      >
        <h2
          id={heading}
          className="sticky top-0 z-[1] bg-ap-ground px-[10px] pb-2 font-sans text-[12px] font-semibold text-ap-muted"
        >
          Your chats
        </h2>
        {guest ? (
          <GuestChats
            onLocked={() => {
              setLocked("chats");
              navEvent("locked_opened", { surface });
            }}
          />
        ) : nav.chats && nav.chats.length ? (
          groupChats(nav.chats, nav.pins, nav.now, nav.timeZone).map((g) => (
            <section key={g.label} aria-label={g.label} className="mt-1 first:mt-0">
              <h3 className="px-[10px] pb-1 pt-2 font-sans text-[12px] text-ap-muted">{g.label}</h3>
              <ul className="flex flex-col gap-0.5">
                {g.chats.map((c) => (
                  <ChatRow
                    key={c.id}
                    chat={c}
                    on={c.id === chatId}
                    busy={newChatBusy}
                    pinned={nav.pins.has(c.id)}
                    onOpenChat={onOpenChat}
                    onChatDeleted={onChatDeleted}
                    onNavigate={onNavigate}
                    surface={surface}
                  />
                ))}
              </ul>
            </section>
          ))
        ) : nav.failed ? (
          <p role="status" className="px-[10px] text-[13px] leading-snug text-ap-muted">
            Your chats didn’t load.{" "}
            <button
              type="button"
              aria-disabled={retrying || undefined}
              onClick={async () => {
                if (retrying) return;
                setRetrying(true);
                await nav.reload();
                setRetrying(false);
              }}
              className={`font-semibold text-ap-ink underline underline-offset-2 ${RING}`}
            >
              {retrying ? "Loading…" : "Try again"}
            </button>
          </p>
        ) : nav.chats ? (
          <p className="px-[10px] text-[13px] leading-snug text-ap-muted">
            {nav.remember ? (
              "Your chats will show up here."
            ) : (
              <>
                Mira doesn’t keep your chats right now. You can change that in{" "}
                <Link
                  href="/mira/settings#privacy"
                  prefetch={false}
                  onClick={onNavigate}
                  className={`font-semibold text-ap-ink underline underline-offset-2 ${RING}`}
                >
                  Settings
                </Link>
                .
              </>
            )}
          </p>
        ) : null}
      </nav>

      {/* Signed out: Hana's "Keep this conversation" (final board, 1 Dec 2026), at the foot of the
      sidebar and the phone menu; not on the closed rail. */}
      {guest ? (
        <section
          aria-labelledby={`${heading}-keep`}
          className="mx-3 mb-3 shrink-0 rounded-2xl border border-ap-line bg-white p-3.5 group-data-[closed=true]/side:hidden"
        >
          <h2 id={`${heading}-keep`} className="font-sans text-[14px] font-bold text-ap-ink">
            Keep this conversation
          </h2>
          <p className="mt-1 text-[13px] leading-snug text-ap-body">
            Sign up free so Mira remembers what matters to you, on every device.
          </p>
          <Link
            href="/mira/start"
            prefetch={false}
            onClick={() => {
              navEvent("signup_opened", { surface });
              onNavigate?.();
            }}
            className={`${SIGN_UP_BUTTON} mt-3 w-full`}
          >
            Sign up free
          </Link>
        </section>
      ) : null}
      <div className="mt-auto shrink-0 border-t border-ap-line px-3 pb-3 pt-2">
        <button
          type="button"
          title={tip("Need support right now?")}
          onClick={onSupport}
          className={`${ROW} text-ap-plum hover:bg-ap-ink/[0.05] active:bg-ap-ink/[0.08]`}
        >
          <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center">
            <Icon size={20}>{SUPPORT_GLYPH}</Icon>
          </span>
          <span className={LABEL}>Need support right now?</span>
        </button>
        {guest ? (
          <Link
            href="/mira/start"
            prefetch={false}
            title={tip("Sign in")}
            onClick={() => {
              navEvent("signup_opened", { surface });
              onNavigate?.();
            }}
            className={`${ROW} mt-1 h-14 ${tone(false)} font-normal`}
          >
            <span
              aria-hidden="true"
              className="-ml-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ap-lilac text-ap-plum"
            >
              <Icon size={17}>{PERSON_GLYPH}</Icon>
            </span>
            <span className={`${LABEL} flex flex-col gap-0.5 leading-tight`}>
              <span className="truncate font-semibold text-ap-ink">Sign in</span>
              <span className="truncate text-[12px] text-ap-muted">or sign up free</span>
            </span>
          </Link>
        ) : (
          <Link
            href={SETTINGS.href}
            prefetch={false}
            aria-current={active === "settings" ? "page" : undefined}
            title={tip("Settings")}
            onClick={() => {
              if (active !== "settings") navEvent("place_opened", { place: "settings", surface });
              onNavigate?.();
            }}
            className={`${ROW} mt-1 h-14 ${tone(active === "settings")} font-normal`}
          >
            <span
              aria-hidden="true"
              className="-ml-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ap-lilac text-[13px] font-bold text-ap-plum"
            >
              {initial}
            </span>
            <span className={`${LABEL} flex flex-col gap-0.5 leading-tight`}>
              <span className="truncate font-semibold text-ap-ink">
                {who || mail || "Your account"}
              </span>
              {who && mail ? (
                <span className="truncate text-[12px] text-ap-muted">{mail}</span>
              ) : null}
            </span>
            <span
              aria-hidden="true"
              className="text-ap-muted transition-opacity duration-150 group-data-[closed=true]/side:opacity-0"
            >
              <Icon size={18}>{SETTINGS.icon}</Icon>
            </span>
            <span className="sr-only">, Settings</span>
          </Link>
        )}
      </div>
      {locked ? (
        <Modal
          label={locked === "search" ? "Search your chats" : "Keep your chats"}
          closeOnBackdrop
          onClose={() => setLocked(null)}
        >
          <h2
            data-autofocus
            tabIndex={-1}
            className="font-serif text-[22px] font-medium outline-none"
          >
            {locked === "search" ? "Search your chats" : "Keep your chats"}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ap-body">
            With a free account, Mira keeps your chats here, so you can search them and pick up
            where you left off.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setLocked(null)}
              className={`min-h-[44px] rounded-full px-4 text-[15px] font-semibold text-ap-muted ${RING}`}
            >
              Not now
            </button>
            <Link
              href="/mira/start"
              prefetch={false}
              onClick={() => {
                navEvent("signup_opened", { surface });
                onNavigate?.();
              }}
              className={`inline-flex min-h-[44px] items-center rounded-full bg-ap-ink px-5 text-[15px] font-bold text-white ${RING}`}
            >
              Sign up free
            </Link>
          </div>
          <p className="mt-3 text-[13px] text-ap-muted">
            Have an account?{" "}
            <Link
              href="/mira/start"
              prefetch={false}
              onClick={() => {
                navEvent("signup_opened", { surface });
                onNavigate?.();
              }}
              className={`underline underline-offset-2 ${RING}`}
            >
              Sign in
            </Link>
          </p>
        </Modal>
      ) : null}
      {searching ? (
        <ChatSearch
          busy={newChatBusy}
          onClose={() => setSearching(false)}
          onPick={(id) => {
            setSearching(false);
            navEvent("chat_opened", { surface });
            onNavigate?.();
            onOpenChat?.(id);
          }}
          inPlace={Boolean(onOpenChat)}
        />
      ) : null}
    </>
  );
}

/** A chat's ⋯ actions, as quiet pills in the row itself (no floating menu to clip or lose). */
const TRAY = `inline-flex h-8 items-center rounded-full border border-ap-line bg-white px-3 text-[13px] font-semibold transition-colors hover:bg-ap-ground ${RING}`;

/**
 * One chat in the list: open it (in place on the chat page), or its ⋯ for Rename and Delete,
 * right there in the row. Rename edits the title where it stands (Enter or leaving the field saves,
 * Escape keeps it); Delete asks first, as every delete in Mira does.
 */
function ChatRow({
  chat: c,
  on,
  busy,
  pinned,
  onOpenChat,
  onChatDeleted,
  onNavigate,
  surface,
}: {
  chat: ChatSummary;
  on: boolean;
  /** Mira writes, a voice session runs or the sign-up card shows: the list waits, as New chat does. */
  busy: boolean;
  /** Pinned in this browser: first in the list, and its ⋯ offers Unpin. */
  pinned: boolean;
  onOpenChat?: (id: string) => void;
  onChatDeleted?: (id: string) => void;
  onNavigate?: () => void;
  surface: NavSurface;
}) {
  const nav = useMiraNav();
  const field = useId();
  const row = useRef<HTMLLIElement | null>(null);
  /** Rename is settled (saved, or kept with Escape): the field's blur as it goes changes nothing. */
  const done = useRef(false);
  // The name it had when the list was drawn: a new one (Mira's, or the person's) resolves in.
  const [named] = useState(c.title);
  const held = busy && !on;
  const [mode, setMode] = useState<"idle" | "actions" | "rename" | "delete" | "busy">("idle");
  // Enter or Escape in the field: the focus comes back to the chat's ⋯, never to the page.
  const more = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (mode !== "idle" || !refocus.current) return;
    refocus.current = false;
    more.current?.focus();
  }, [mode]);
  const [draft, setDraft] = useState(c.title);
  const [error, setError] = useState<string | null>(null);
  const href = `/mira?chat=${c.id}`;
  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window (a modifier, the middle button) is the browser's own: never held.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    // The chat on screen is already open; and while Mira writes, a voice session runs or the
    // sign-up card shows, the chat waits, as New chat does.
    if (on || held) return e.preventDefault();
    navEvent("chat_opened", { surface });
    if (onOpenChat) {
      e.preventDefault();
      onOpenChat(c.id);
    }
    onNavigate?.();
  };
  async function rename() {
    const title = draft.replace(/\s+/g, " ").trim();
    if (!title || title === c.title) return setMode("idle");
    done.current = true; // the blur as the field goes changes nothing
    setMode("busy");
    const r = await miraApi<{ title?: string }>(`/api/mira/chats/${c.id}`, {
      method: "PATCH",
      body: { title },
    });
    if (!r.ok) {
      done.current = false;
      setError(r.data.error ?? "That didn't save. Please try again.");
      return setMode("rename");
    }
    nav?.setChats((all) =>
      all.map((x) => (x.id === c.id ? { ...x, title: r.data.title ?? title } : x))
    );
    setError(null);
    setMode("idle");
  }
  async function remove() {
    if (mode === "busy") return;
    setMode("busy");
    const r = await miraApi(`/api/mira/chats/${c.id}`, { method: "DELETE" });
    if (!r.ok && r.status !== 404) {
      setError(r.data.error ?? "That didn't go through. Please try again.");
      return setMode("delete");
    }
    // The focus goes on to the next chat in the list (or the one before), never to the page.
    const li = row.current;
    const rows = [...(li?.closest("nav")?.querySelectorAll("li") ?? [])];
    const at = li ? rows.indexOf(li) : -1;
    const near = [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0)).reverse()];
    near
      .map((r) => r.querySelector("a"))
      .find(Boolean)
      ?.focus();
    nav?.setChats((all) => all.filter((x) => x.id !== c.id));
    onChatDeleted?.(c.id);
  }

  if (mode === "rename" || (mode === "busy" && draft !== c.title && !error)) {
    return (
      <li className="px-0.5 py-0.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            refocus.current = true;
            void rename();
          }}
        >
          <label htmlFor={field} className="sr-only">
            Rename this chat
          </label>
          <input
            id={field}
            autoFocus
            value={draft}
            maxLength={80}
            dir="auto"
            aria-describedby={error ? `${field}-error` : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => {
              if (!done.current) void rename();
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              done.current = true;
              refocus.current = true;
              setDraft(c.title);
              setError(null);
              setMode("idle");
            }}
            className="h-9 w-full rounded-[10px] border border-ap-purple bg-white px-[10px] text-[16px] text-ap-ink outline-none"
          />
        </form>
        {error ? (
          <p
            id={`${field}-error`}
            role="alert"
            className="px-[10px] pt-1 text-[12px] text-ap-bad-ink"
          >
            {error}
          </p>
        ) : null}
      </li>
    );
  }
  if (mode === "delete" || mode === "busy") {
    return (
      <li ref={row} className="py-1">
        <ConfirmDelete
          question={`Delete “${c.title}”? Its messages are deleted for good. This can't be undone.`}
          busy={mode === "busy"}
          error={error}
          onConfirm={() => void remove()}
          onKeep={() => {
            setError(null);
            setMode("idle");
          }}
        />
      </li>
    );
  }
  const linkClass = `${ROW} pr-10 ${on ? "bg-ap-ink/[0.07] font-medium text-ap-ink" : "text-ap-body hover:bg-ap-ink/[0.05] hover:text-ap-ink active:bg-ap-ink/[0.08]"} ${held ? "cursor-not-allowed opacity-50" : ""}`;
  const label = (
    <span
      key={c.title}
      dir="auto"
      className={`min-w-0 flex-1 truncate ${c.title !== named ? "motion-safe:animate-mira-word" : ""}`}
    >
      {c.title}
    </span>
  );
  return (
    <li
      className="group/chat relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && mode === "actions") setMode("idle");
      }}
    >
      <Link
        href={href}
        prefetch={false}
        aria-current={on ? "page" : undefined}
        aria-disabled={held || undefined}
        onClick={open}
        className={linkClass}
      >
        {label}
      </Link>
      <button
        type="button"
        ref={more}
        aria-label={`More for “${c.title}”`}
        aria-expanded={mode === "actions"}
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) setMode(mode === "actions" ? "idle" : "actions");
        }}
        className={`absolute right-1 top-0 flex h-11 w-8 items-center justify-center rounded-lg text-ap-muted hover:text-ap-ink lg:h-9 ${surface === "menu" || mode === "actions" || on ? "" : "transition-opacity duration-150 motion-reduce:transition-none lg:[@media(hover:hover)]:opacity-0 lg:[@media(hover:hover)]:group-focus-within/chat:opacity-100 lg:[@media(hover:hover)]:group-hover/chat:opacity-100"} ${RING}`}
      >
        <Icon size={18}>{MORE_GLYPH}</Icon>
      </button>
      {mode === "actions" ? (
        <div className="flex gap-1.5 px-[10px] pb-2 pt-1 motion-safe:animate-mira-reply">
          <button
            type="button"
            onClick={() => {
              if (!pinned) navEvent("chat_pinned", { surface });
              nav?.togglePin(c.id);
              setMode("idle");
            }}
            className={TRAY}
          >
            {pinned ? "Unpin" : "Pin"}
          </button>
          <button
            type="button"
            onClick={() => {
              done.current = false;
              setDraft(c.title);
              setMode("rename");
            }}
            className={TRAY}
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => setMode("delete")}
            className={`${TRAY} text-ap-bad-ink`}
          >
            Delete
          </button>
        </div>
      ) : null}
    </li>
  );
}

/**
 * Search chats (29 Nov 2026): the person's chats by their names, as they type, newest first;
 * Enter opens the first. Mira's own names make this worth having.
 */
function ChatSearch({
  busy,
  onClose,
  onPick,
  inPlace,
}: {
  /** Mira writes, a voice session runs or the sign-up card shows: the chats wait, as in the list. */
  busy: boolean;
  onClose: () => void;
  onPick: (id: string) => void;
  inPlace: boolean;
}) {
  const nav = useMiraNav();
  const [q, setQ] = useState("");
  const results = useRef<HTMLDivElement | null>(null);
  const all = nav?.chats ?? [];
  const words = q.trim().toLowerCase();
  const found = all.filter((c) => c.title.toLowerCase().includes(words)).slice(0, 50);
  // Inside messages too (29 Nov 2026), from two letters, a moment after the typing stops.
  const [inMessages, setInMessages] = useState<{ words: string; found: FoundMessage[] } | null>(
    null
  );
  useEffect(() => {
    if (words.length < 2) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      const r = await miraApi<{ results?: FoundMessage[] }>(
        `/api/mira/chats/search?q=${encodeURIComponent(words)}`
      );
      if (live) setInMessages({ words, found: r.ok ? (r.data.results ?? []) : [] });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [words]);
  const byName = new Set(found.map((c) => c.id));
  const messageHits =
    words.length >= 2 && inMessages?.words === words
      ? inMessages.found.filter((f) => !byName.has(f.chatId))
      : [];
  const settled = words.length < 2 || inMessages?.words === words;
  const open = (id: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (busy) return e.preventDefault();
    if (inPlace) e.preventDefault();
    onPick(id);
  };
  const hitClass = `${ROW} text-ap-body hover:bg-ap-ink/[0.05] hover:text-ap-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
  return (
    <Modal label="Search chats" closeOnBackdrop onClose={onClose}>
      <label htmlFor="mira-chat-search" className="font-serif text-[22px] font-medium">
        Search chats
      </label>
      <input
        id="mira-chat-search"
        data-autofocus
        type="search"
        value={q}
        autoComplete="off"
        placeholder="A word from a chat or its messages"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          results.current?.querySelector<HTMLAnchorElement>("a")?.click();
        }}
        className="mt-3 h-12 w-full rounded-full border border-ap-field bg-white px-5 text-[16px] text-ap-ink outline-none placeholder:text-ap-muted focus:border-ap-purple [&::-webkit-search-cancel-button]:hidden"
      />
      <div ref={results} className="-mx-2 mt-3 max-h-[50dvh] overflow-y-auto">
        {found.length ? (
          <ul className="flex flex-col gap-0.5">
            {found.map((c, i) => (
              <li key={c.id}>
                <Link
                  href={`/mira?chat=${c.id}`}
                  prefetch={false}
                  aria-disabled={busy || undefined}
                  onClick={open(c.id)}
                  className={`${hitClass} ${i === 0 && words ? "bg-ap-ink/[0.05] text-ap-ink" : ""}`}
                >
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {c.title}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {messageHits.length ? (
          <>
            <h3 className="px-[10px] pb-1 pt-3 text-[12px] text-ap-muted">In messages</h3>
            <ul className="flex flex-col gap-0.5">
              {messageHits.map((f, i) => (
                <li key={f.chatId}>
                  <Link
                    href={`/mira?chat=${f.chatId}`}
                    prefetch={false}
                    aria-disabled={busy || undefined}
                    onClick={open(f.chatId)}
                    className={`${hitClass} !h-auto flex-col !items-start gap-0.5 !whitespace-normal py-2 ${i === 0 && !found.length ? "bg-ap-ink/[0.05] text-ap-ink" : ""}`}
                  >
                    <span dir="auto" className="w-full truncate font-medium text-ap-ink">
                      {f.title}
                    </span>
                    <span dir="auto" className="line-clamp-2 text-[13px] text-ap-muted">
                      {f.snippet}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {!found.length && !messageHits.length && settled ? (
          <p role="status" className="px-2 pt-1 text-[14px] text-ap-muted">
            {all.length
              ? "No chat has that in its name or its messages."
              : "Your chats will show up here."}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** A person outline: the signed-out account row. */
const PERSON_GLYPH = (
  <>
    <circle cx="12" cy="8.5" r="3.5" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </>
);

/** A padlock: what a free account opens. */
const LOCK_GLYPH = (
  <>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </>
);

/**
 * Signed out, "Your chats" as the list would look, behind a free account (Eman, LoveIQ Sync 30 Nov
 * 2026, agreed: "when people try to click it, they must sign in"). The rows are shapes, never
 * made-up chats; a tap asks for the account, as Search chats does.
 */
function GuestChats({ onLocked }: { onLocked: () => void }) {
  return (
    <div className="px-[10px]">
      <button
        type="button"
        onClick={onLocked}
        aria-label="Your chats, with a free account"
        className={`block w-full rounded-[10px] text-left text-ap-muted hover:bg-ap-ink/[0.04] ${RING}`}
      >
        <span aria-hidden="true" className="flex flex-col gap-1 py-1">
          {[78, 58, 68].map((w) => (
            <span key={w} className="flex h-8 items-center gap-2.5 px-1.5">
              <Icon size={15}>{LOCK_GLYPH}</Icon>
              <span className="h-2 rounded-full bg-ap-ink/[0.09]" style={{ width: `${w}%` }} />
            </span>
          ))}
        </span>
      </button>
    </div>
  );
}
