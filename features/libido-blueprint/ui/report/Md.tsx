/**
 * A Text Library text as the report shows it: **bold** stays bold, a line break starts a new line.
 * The texts come from our own library, never from a reader, so this is the only markup they carry.
 */
import { Fragment, type FC } from "react";

export const Md: FC<{
  text: string;
  className?: string;
  as?: "p" | "span" | "h1" | "h2" | "h3";
}> = ({ text, className, as: Tag = "span" }) => (
  <Tag className={className}>
    {text.split("\n").map((line, i) => (
      <Fragment key={i}>
        {i > 0 && <br />}
        {line.split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
          part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
            <strong key={j} className="font-bold text-[#161021]">
              {part.slice(2, -2)}
            </strong>
          ) : (
            <Fragment key={j}>{part}</Fragment>
          )
        )}
      </Fragment>
    ))}
  </Tag>
);

/** The same text with its markup taken off: for an aria-label or a title. */
export const plain = (text: string): string => text.replace(/\*\*/g, "").replace(/\n/g, " ");
