import { Fragment } from "react";
import type { Rich } from "@features/guides/content/body-confidence";
import { GRAD_TEXT } from "./styles";

/**
 * A line of the guide with the board's inline looks: bold in ink, ink alone, italic, the brand
 * gradient, a line break. Each look's classes can be set where the board draws it otherwise.
 */
export function RichText({
  parts,
  b = "text-ap-ink",
  ink = "text-ap-ink",
  i = "",
  g = GRAD_TEXT,
}: {
  parts: Rich;
  b?: string;
  ink?: string;
  i?: string;
  g?: string;
}) {
  return (
    <>
      {parts.map((p, k) => {
        if (p === "br") return <br key={k} />;
        if (typeof p === "string") return <Fragment key={k}>{p}</Fragment>;
        if ("b" in p)
          return (
            <b key={k} className={b}>
              {p.b}
            </b>
          );
        if ("ink" in p)
          return (
            <span key={k} className={ink}>
              {p.ink}
            </span>
          );
        if ("i" in p)
          return (
            <i key={k} className={i}>
              {p.i}
            </i>
          );
        return (
          <span key={k} className={g}>
            {p.g}
          </span>
        );
      })}
    </>
  );
}
