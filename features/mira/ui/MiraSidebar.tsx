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
import { Wordmark } from "./MiraShell";
import { Modal } from "./SupportPanel";
import { miraApi } from "./api";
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
export const PAGES: Page[] = [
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
};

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
  children,
}: {
  chats?: ChatSummary[] | null;
  failed?: boolean;
  remember?: boolean;
  name?: string | null;
  email?: string | null;
  closed?: boolean;
  children: ReactNode;
}) {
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
    }),
    [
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
  /**
   * On the chat page a chat opens by loading its page anew, so it starts exactly as it does from
   * any link (the chat's state is never carried from one chat into the next).
   */
  reloadChats?: boolean;
  /** The account, where the page knows it better than the layout (Home's own read). */
  name?: string | null;
  email?: string | null;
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
  reloadChats = false,
  name,
  email,
  closed = false,
  surface,
  onNavigate,
}: SidebarProps & { closed?: boolean; surface: NavSurface; onNavigate?: () => void }) {
  const nav = useMiraNav();
  const heading = useId();
  const [retrying, setRetrying] = useState(false);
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

  const openChat = (on: boolean) => (e: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window (a modifier, the middle button) is the browser's own: never held.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    // The chat on screen is already open; and while Mira writes, a voice session runs or the
    // sign-up card shows, the chat waits, as New chat does (its page would load over them).
    if (on || newChatBusy) return e.preventDefault();
    navEvent("chat_opened", { surface });
    onNavigate?.();
  };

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
        {nav.chats && nav.chats.length ? (
          <ul className="flex flex-col gap-0.5">
            {nav.chats.map((c) => {
              const on = c.id === chatId;
              const held = newChatBusy && !on;
              const className = `${ROW} ${on ? "bg-ap-ink/[0.07] font-medium text-ap-ink" : "text-ap-body hover:bg-ap-ink/[0.05] hover:text-ap-ink active:bg-ap-ink/[0.08]"} ${held ? "cursor-not-allowed opacity-50" : ""}`;
              const label = (
                <span dir="auto" className="min-w-0 flex-1 truncate">
                  {c.title}
                </span>
              );
              const href = `/mira?chat=${c.id}`;
              return (
                <li key={c.id}>
                  {reloadChats ? (
                    <a
                      href={href}
                      aria-current={on ? "page" : undefined}
                      aria-disabled={held || undefined}
                      onClick={openChat(on)}
                      className={className}
                    >
                      {label}
                    </a>
                  ) : (
                    <Link
                      href={href}
                      prefetch={false}
                      aria-current={on ? "page" : undefined}
                      aria-disabled={held || undefined}
                      onClick={openChat(on)}
                      className={className}
                    >
                      {label}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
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
      </div>
    </>
  );
}
