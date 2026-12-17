"use client";

import Script, { type ScriptProps } from "next/script";
import { useEffect, useState } from "react";
import { type ConsentCategory, readConsent } from "@shared/consent/consent";
import { CONSENT_CHANGE_EVENT } from "./ConsentBanner";

/**
 * A third-party script that loads only once the visitor allows its category in the cookie banner:
 * on load when the stored answer allows it, or at the moment they allow it. Withdrawing consent
 * does not unload a script that already ran (as with CookieYes, the page is not reloaded).
 */
export default function ConsentedScript({
  category,
  ...script
}: ScriptProps & { category: ConsentCategory }) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const check = () => {
      if (readConsent(document.cookie).categories[category]) setAllowed(true);
    };
    check();
    window.addEventListener(CONSENT_CHANGE_EVENT, check);
    return () => window.removeEventListener(CONSENT_CHANGE_EVENT, check);
  }, [category]);
  return allowed ? <Script {...script} /> : null;
}
