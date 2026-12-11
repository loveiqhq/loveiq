import Image from "next/image";
import type { MIRA_PREVIEW } from "@features/guides/content/body-confidence";
import { MiraChat, type Crisis } from "./MiraChat";
import { RichText } from "./RichText";
import { GRAD_TEXT } from "./styles";

/**
 * "Talk to Mira about your body confidence" (#chat), as Mark's board draws it since 4 Dec: Mira
 * "as we now show Mira", /mira's welcome as built (features/mira/ui/MiraChat.tsx). Her photo before
 * her name, what she's trained on, then her chat (MiraChat: the real Mira, under her rules) in one
 * centred column over the brand's soft glow. Phones take /mira's own phone sizes (the title 30px,
 * the photo 34px), as the board's phone parts still draw the earlier card.
 * `signedIn` and `stopped` (under 18) are read by the page, as /mira's.
 */
export function MiraPreview({
  copy,
  start,
  startChips,
  crisis,
  signedIn = false,
  stopped = false,
}: {
  copy: typeof MIRA_PREVIEW;
  start: string;
  startChips: string[];
  crisis: Crisis;
  signedIn?: boolean;
  stopped?: boolean;
}) {
  // The title reads as one line; Mira's photo sits before her name.
  const at = copy.title.indexOf(copy.name);
  return (
    <section
      className="relative overflow-hidden bg-white pt-[96px] pb-[72px] max-[640px]:pt-[56px] max-[640px]:pb-[48px]"
      id="chat"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[46%] w-[980px] h-[560px] -ml-[490px] -mt-[280px] rounded-full blur-[72px] [background:radial-gradient(closest-side_at_28%_58%,rgba(254,104,57,0.14),rgba(254,104,57,0)_100%),radial-gradient(closest-side_at_52%_42%,rgba(191,102,217,0.16),rgba(191,102,217,0)_100%),radial-gradient(closest-side_at_74%_60%,rgba(149,142,246,0.18),rgba(149,142,246,0)_100%)]"
      />
      <div className="wrap relative flex flex-col items-center">
        <div className="w-full max-w-[760px] flex flex-col gap-[22px]">
          <div className="flex flex-col items-center gap-[14px] pb-[6px] text-center">
            <h2 className="m-0 font-serif font-medium text-[40px] leading-[48px] tracking-[-0.01em] text-ap-ink text-balance max-[720px]:text-[30px] max-[720px]:leading-[1.2]">
              {copy.title.slice(0, at)}
              <Image
                src="/images/mira/mira.webp"
                alt=""
                width={46}
                height={46}
                unoptimized
                className="inline-block w-[46px] h-[46px] rounded-full object-cover object-[50%_30%] align-[-10px] max-[720px]:w-[34px] max-[720px]:h-[34px] max-[720px]:align-[-7px]"
              />{" "}
              <span className={`font-semibold ${GRAD_TEXT}`}>{copy.name}</span>
              {copy.title.slice(at + copy.name.length)}
            </h2>
            <p className="m-0 text-[14px] leading-[20px] text-ap-muted text-balance max-[640px]:text-[13px]">
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#bf66d9"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="inline-block mr-[6px] align-[-2px]"
              >
                <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
              </svg>
              <RichText parts={copy.trained} b="font-semibold text-ap-body" />
            </p>
          </div>
          <MiraChat
            copy={{
              name: copy.name,
              inputLabel: copy.inputLabel,
              placeholder: copy.placeholder,
              send: copy.send,
              talk: copy.talk,
              talkLabel: copy.talkLabel,
              talkTitle: copy.talkTitle,
              foot: copy.foot,
            }}
            start={start}
            startChips={startChips}
            crisis={crisis}
            signedIn={signedIn}
            stopped={stopped}
          />
        </div>
      </div>
    </section>
  );
}
