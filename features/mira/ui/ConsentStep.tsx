import Link from "next/link";

/**
 * The consent step, in the chat under the box (Mark, LoveIQ Sync 30 Nov 2026), worded as Marcus's
 * board "01 · confirm 18+ and terms": 18+ with the consent to sensitive data (the wording
 * CONSENT_VERSION names), then the terms on their own. Ticking both is the agreement (MiraChat;
 * the guide's Mira card, features/guides/ui/MiraChat.tsx, asks it the same way).
 */
export function ConsentStep({
  ticks,
  onTick,
  asked,
  heading: Heading = "h2",
}: {
  ticks: { adult: boolean; terms: boolean };
  onTick: (which: "adult" | "terms", value: boolean) => void;
  /** Something waits for the ticks: a typed message, or Talk. */
  asked: "message" | "talk" | null;
  /** The step's title is a heading at this level: h3 under a page section's h2 (the guide). */
  heading?: "h2" | "h3";
}) {
  const box = "mt-[2px] h-[18px] w-[18px] shrink-0 cursor-pointer accent-ap-purple";
  const link = "underline underline-offset-2";
  return (
    <section
      id="mira-consent"
      aria-labelledby="mira-consent-title"
      className={`mt-3 rounded-[22px] border bg-white px-4 py-3.5 text-left shadow-[0_6px_24px_-18px_rgba(22,16,33,0.3)] transition-colors sm:px-5 ${asked ? "border-ap-purple" : "border-ap-field"}`}
    >
      <Heading id="mira-consent-title" className="font-serif text-[17px] font-medium text-ap-ink">
        Before you talk to Mira
      </Heading>
      <div className="mt-2 flex flex-col gap-2.5 text-[14px] leading-snug text-ap-body">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={ticks.adult}
            onChange={(e) => onTick("adult", e.target.checked)}
            className={box}
          />
          <span>
            I&apos;m 18 or older, and I agree that Mira may process what I share about my sex life
            and health to coach me, and to count, without my words, how Mira is used and whether she
            helps. Mira keeps our conversation, to coach me and so her team can read it to improve
            her. Our analytics tools also see what I type.{" "}
            <Link href="/mira/privacy" className={link}>
              How Mira handles your data
            </Link>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={ticks.terms}
            onChange={(e) => onTick("terms", e.target.checked)}
            className={box}
          />
          <span>
            I accept the{" "}
            <a href="/terms-and-conditions" target="_blank" className={link}>
              Terms &amp; Conditions
            </a>
            ,{" "}
            <a href="/terms-of-use" target="_blank" className={link}>
              Terms of Use
            </a>{" "}
            and{" "}
            <a href="/digital-content-terms" target="_blank" className={link}>
              Digital Content &amp; Subscription Terms
            </a>
            , and I have read the{" "}
            <a href="/privacy-policy" target="_blank" className={link}>
              Privacy Policy
            </a>{" "}
            and the{" "}
            <a href="/medical-disclaimer" target="_blank" className={link}>
              Medical &amp; Psychological Disclaimer
            </a>
            .
          </span>
        </label>
      </div>
      <p
        role="status"
        className={`mt-2.5 text-[13px] ${asked ? "font-semibold text-ap-plum" : "text-ap-muted"}`}
      >
        {asked === "talk"
          ? "Tick both boxes and Talk starts."
          : asked
            ? "Tick both boxes and your message goes to Mira."
            : "No account needed. Mira can be wrong and is not a therapist."}
      </p>
    </section>
  );
}
