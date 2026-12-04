"use client";

import { OPEN_SETTINGS_EVENT } from "./ConsentBanner";

/** Opens the cookie settings (the banner's dialog) from anywhere: footers, the cookie policy. */
export default function CookieSettingsButton({
  className,
  children = "Cookie settings",
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-consent-open=""
      className={className}
      onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT))}
    >
      {children}
    </button>
  );
}
