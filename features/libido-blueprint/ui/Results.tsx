"use client";

/**
 * A first view of a finished Libido Blueprint: the two dials, the three desire lines, how common the
 * dial mix is, the top turn-on and turn-off, and how desire starts. Labels come from the spec; the
 * report itself (texts and logic) is specified separately and is not built yet.
 */
import {
  BAND_LABELS,
  KINDS,
  SOURCES,
  type Banded,
  type DesireStyle,
  type LibidoResult,
} from "../logic/score";

const STYLE: Record<DesireStyle, string> = {
  S0: "Right now, desire rarely starts for you, on its own or with touch.",
  S1: "Your desire often starts on its own, before anything has happened.",
  S2: "Your desire mostly starts on its own.",
  S3: "Your desire starts both ways: on its own and with closeness.",
  S4: "Your desire mostly starts with closeness and touch.",
  S5: "Your desire starts with closeness and touch.",
};

const kindLabel = (source: keyof typeof KINDS, id: string) =>
  KINDS[source].find((k) => k.id === id)?.label ?? id;

function Meter({ label, value }: { label: string; value: Banded }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[16px] font-medium text-ap-ink">{label}</span>
        <span className="text-[14px] text-ap-plum">{BAND_LABELS[value.band]}</span>
      </div>
      <div className="relative h-2 rounded-full bg-[#f0eef4]" aria-hidden>
        <span
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[rgb(var(--ap-purple))] shadow"
          style={{ left: `${Math.min(97, Math.max(3, value.percentile))}%` }}
        />
      </div>
      {value.nIn10 >= 1 && value.nIn10 <= 9 && (
        <p className="text-[14px] text-ap-muted">{value.nIn10} in 10 people have more than you.</p>
      )}
    </div>
  );
}

export default function Results({ result: r }: { result: LibidoResult }) {
  const group = r.normGender === "other" ? "people" : r.normGender;
  return (
    <main className="min-h-screen bg-white px-5 pb-16 pt-10 font-sans text-ap-body sm:pt-16">
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-10">
        <header className="flex flex-col gap-3">
          <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-ap-plum">
            LoveIQ · Beta
          </p>
          <h1 className="font-serif text-[34px] leading-[1.1] text-ap-ink">
            Your Desire Blueprint
          </h1>
          <p className="text-[16px]">
            A first look at your scores. Your full report is still being written.
          </p>
        </header>

        <section className="flex flex-col gap-6" aria-labelledby="lb-dials">
          <h2 id="lb-dials" className="font-serif text-[22px] text-ap-ink">
            Turning on and off
          </h2>
          <Meter label="Turning on" value={r.acc} />
          <Meter label="Turning off" value={r.brk} />
          {r.rarity && <p className="text-[15px]">{r.rarity.text}</p>}
          <p className="text-[13px] text-ap-muted">Compared with {group} your age.</p>
        </section>

        <section className="flex flex-col gap-6" aria-labelledby="lb-lines">
          <h2 id="lb-lines" className="font-serif text-[22px] text-ap-ink">
            How much you want
          </h2>
          <Meter label="With a partner" value={r.lines.P} />
          <Meter label="Toward other people" value={r.lines.O} />
          <Meter label="On your own" value={r.lines.S} />
          <p className="text-[13px] text-ap-muted">
            Compared with {r.normGender === "men" ? "men" : "women"}.
          </p>
        </section>

        <section className="flex flex-col gap-3" aria-labelledby="lb-top">
          <h2 id="lb-top" className="font-serif text-[22px] text-ap-ink">
            What matters most for you
          </h2>
          <p className="text-[16px]">
            Turns you on most: <strong>{SOURCES[r.topOnSource].label}</strong>, above all{" "}
            {kindLabel(r.topOnSource, r.kinds[r.topOnSource].top).toLowerCase()}.
          </p>
          <p className="text-[16px]">
            Turns you off most: <strong>{SOURCES[r.topOffSource].label}</strong>, above all{" "}
            {kindLabel(r.topOffSource, r.kinds[r.topOffSource].top).toLowerCase()}.
          </p>
          <p className="text-[16px]">{STYLE[r.desireStyle]}</p>
        </section>

        {(r.context.flagPhq || r.context.flagGad) && (
          <p className="rounded-[16px] bg-[#f5f6f8] px-4 py-3 text-[15px]">
            Some of your answers about the last two weeks were heavy. If that’s how things are, a
            doctor or therapist can help.
          </p>
        )}

        <footer className="flex flex-col gap-3 text-[13px] text-ap-muted">
          <p>This test screens and describes. It’s not a diagnosis.</p>
          <a href="/libido-blueprint" className="underline underline-offset-2">
            Start again
          </a>
        </footer>
      </div>
    </main>
  );
}
