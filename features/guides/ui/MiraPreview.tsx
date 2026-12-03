import type { MIRA_PREVIEW } from "@features/guides/content/body-confidence";
import { MiraChat, type Crisis } from "./MiraChat";
import { GRAD_TEXT, H2 } from "./styles";

/**
 * "Talk to Mira about your body confidence" (#chat): what Mira is, beside her chat (MiraChat: the
 * real Mira, under her rules). `signedIn` and `stopped` (under 18) are read by the page, as /mira's.
 * On phones the board stacks it: heading, line, figures, note, then the chat. (Its rules to move
 * the chat up never win against the column's own display, so the board draws it this way.)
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
  return (
    <section className="bg-white py-[80px] max-[640px]:pt-[48px] max-[640px]:pb-[56px]" id="chat">
      <div className="wrap flex flex-wrap gap-[48px] items-start max-[640px]:flex-col max-[640px]:items-stretch max-[640px]:gap-[16px]">
        <div className="flex-[1_1_300px] flex flex-col gap-[14px]">
          <h2 className={H2}>{copy.title}</h2>
          <p className="m-0 text-[16px] leading-[1.65] text-ap-body">{copy.lead}</p>
          <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-[12px] max-[640px]:gap-[8px]">
            {copy.stats.map((s) => (
              <div
                key={s.figure}
                className="bg-ap-lilac rounded-[20px] p-[18px] max-[640px]:p-[14px] max-[640px]:rounded-[16px]"
              >
                <div
                  className={`font-serif font-semibold text-[36px] leading-[1] ${GRAD_TEXT} max-[640px]:text-[28px]`}
                >
                  {s.figure}
                </div>
                <div className="text-[14px] leading-[1.5] text-ap-body mt-[8px]">{s.text}</div>
              </div>
            ))}
          </div>
          <div className="text-[13px] text-ap-muted">{copy.note}</div>
        </div>
        <MiraChat
          copy={{
            name: copy.name,
            role: copy.role,
            inputLabel: copy.inputLabel,
            placeholder: copy.placeholder,
            send: copy.send,
          }}
          start={start}
          startChips={startChips}
          crisis={crisis}
          signedIn={signedIn}
          stopped={stopped}
        />
      </div>
    </section>
  );
}
