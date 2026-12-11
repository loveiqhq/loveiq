import { STAGE_CARDS } from "../content";
import "./practice-stages.css";

/** The practices' stage colours on the board: kicker, lock and timing. */
const STAGE_INK = ["#c2410c", "#6b5b95", "#4d4fb3"] as const;

/**
 * "Seven practices. Three stages. From 2 minutes a day." (#practices): the landing board's three
 * stage cards, and the line that leads to the offer (`#offer`, on both pages).
 *
 * The landing page shows it at its own widths. The guide's paywall shows it too (Mark, 5 Dec
 * 2026: "Replace the Whats inside 7 practices with the … section that we have on the landing
 * page"): its column is a phone's at every width, so `column` keeps the phone version and leaves
 * the gutter and the spacing to the paywall. It holds none of the guide's paid words.
 */
export function PracticeStages({ column = false }: { column?: boolean }) {
  const body = (
    <>
      <div className="glp-practices__head">
        <h2 id="lp-practices" className="glp-practices__title">
          Seven practices. Three stages.{" "}
          <span className="glp-practices__grad">From 2 minutes a day.</span>
        </h2>
      </div>
      <div className="glp-practices__grid">
        {STAGE_CARDS.map((stage, i) => (
          <div key={stage.kicker} className={`glp-pcard glp-pcard--${i + 1}`}>
            <div className="glp-pcard__kicker-row">
              <span className="glp-pcard__kicker">{stage.kicker}</span>
            </div>
            <p className="glp-pcard__name">{stage.title}</p>
            <p className="glp-pcard__desc">{stage.body}</p>
            <div className="glp-pcard__foot">
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke={STAGE_INK[i]}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
              <span>{stage.count}</span>
              <span className="glp-pcard__when">{stage.when}</span>
            </div>
          </div>
        ))}
      </div>
      <p className="glp-practices__note">
        Every practice works on your own. Partner steps are always optional.{" "}
        <a href="#offer" className="glp-practices__link">
          See what’s in the guide
        </a>
      </p>
    </>
  );

  return (
    <section
      id="practices"
      aria-labelledby="lp-practices"
      className={column ? "glp-practices glp-practices--column" : "glp-practices"}
    >
      {column ? body : <div className="glp-w">{body}</div>}
    </section>
  );
}
