"use client";

import { useId, useState } from "react";

export interface LandingFaqItem {
  q: string;
  a: string;
}

/**
 * The landing page's questions. All start open, as on Mark's board; each question's button
 * closes and opens its answer.
 */
export function LandingFaq({ items }: { items: readonly LandingFaqItem[] }) {
  const [open, setOpen] = useState<boolean[]>(() => items.map(() => true));
  const id = useId();

  return (
    <ul className="glp-faq__list">
      {items.map((item, i) => {
        const answerId = `${id}-answer-${i}`;
        const isOpen = open[i] ?? true;
        return (
          <li key={item.q} className="glp-faq__item">
            <button
              type="button"
              className="glp-faq__q"
              aria-expanded={isOpen}
              aria-controls={answerId}
              onClick={() => setOpen((all) => all.map((v, j) => (j === i ? !v : v)))}
            >
              <span className="glp-faq__q-text">
                <span className="glp-faq__num">{String(i + 1).padStart(2, "0")}</span>
                <span className="glp-faq__label">{item.q}</span>
              </span>
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#6f6a7a"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={isOpen ? "glp-faq__chev glp-faq__chev--open" : "glp-faq__chev"}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            <p id={answerId} className="glp-faq__a" hidden={!isOpen}>
              {item.a}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
