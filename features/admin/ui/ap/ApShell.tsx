"use client";

import { Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import ApSidebar, { Mark } from "./ApSidebar";
import { FieldInfoProvider } from "./field-info";
import { ApStatusProvider, StaleLine } from "./status";

/**
 * The light frame of AP-Analytics: the sidebar on the left from 1024px, behind a menu button
 * on narrower screens, and the page beside it. The page starts at the sidebar and takes the
 * whole width, so a wide screen shows more tiles to a row and whole tables without scrolling
 * sideways (Marcus, 10 and 11 Nov 2026). The design's boards still draw a centred 1160px
 * column. The admin's dark shell is not used here.
 */
export default function ApShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  // Escape closes the phone menu, from its button or from inside it, and the focus goes back to
  // the button (round 4, 13 Dec 2026).
  const escape = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || !open) return;
    setOpen(false);
    menuButton.current?.focus();
  };

  // The site's body is dark; the bounce past either end of the page should not be.
  useEffect(() => {
    const before = document.body.style.background;
    document.body.style.background = "#f5f6f8";
    return () => {
      document.body.style.background = before;
    };
  }, []);

  return (
    <ApStatusProvider>
      {/* The design's keyboard focus: a 2px purple ring, 2px out. ap-shell: its fields' rules in
          app/globals.css (16px on phones, a readable placeholder, Safari's selects). */}
      {/* --ap-bar: the phone bar's height (its 2.75rem button, 0.5rem above and below, 1px line),
          0 once the sidebar shows; what sticks under it reads it (the coach studio's menu). */}
      <div className="ap-shell min-h-screen bg-ap-ground font-sans text-ap-ink [--ap-bar:calc(3.75rem_+_1px)] lg:flex lg:[--ap-bar:0px] [&_:focus-visible]:outline [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ap-purple">
        <div className="sticky top-0 z-30 flex h-[var(--ap-bar)] items-center justify-between border-b border-ap-line bg-white px-4 py-2 lg:hidden">
          <span className="flex items-center gap-2">
            <Mark />
            <span className="font-serif text-base font-bold">AP-Analytics</span>
            <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-ap-label">
              Admin
            </span>
          </span>
          <button
            ref={menuButton}
            type="button"
            aria-expanded={open}
            aria-controls="ap-sidebar"
            onClick={() => setOpen((o) => !o)}
            onKeyDown={escape}
            className="min-h-11 cursor-pointer rounded-full border border-ap-line bg-white px-4 text-sm font-bold text-ap-ink"
          >
            {open ? "Close menu" : "Menu"}
          </button>
        </div>
        <div
          id="ap-sidebar"
          onKeyDown={escape}
          className={`${open ? "block" : "hidden"} lg:sticky lg:top-0 lg:block lg:h-screen lg:w-[248px] lg:shrink-0 lg:overflow-y-auto`}
        >
          <Suspense fallback={null}>
            <ApSidebar onNavigate={() => setOpen(false)} />
          </Suspense>
        </div>
        <main
          id="main-content"
          className="min-w-0 flex-1 px-4 pb-[72px] pt-7 sm:px-[clamp(16px,3vw,40px)]"
        >
          <div className="flex flex-col gap-6">
            <StaleLine />
            <Suspense fallback={null}>
              <FieldInfoProvider>{children}</FieldInfoProvider>
            </Suspense>
          </div>
        </main>
      </div>
    </ApStatusProvider>
  );
}
