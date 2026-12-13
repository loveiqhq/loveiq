import Image from "next/image";
import type { LIBRARY_COPY } from "@features/guides/content/body-confidence";
import type {
  LIBRARY,
  LIBRARY_TABS,
  Paper,
  TOP3,
} from "@features/guides/content/body-confidence-lists";
import { fill } from "./fill";
import { LibraryBrowse } from "./LibraryBrowse";
import { RichText } from "./RichText";
import { H2, TAG } from "./styles";

/**
 * "Books & more" (#library): the guide's top 3 books, then more by type (LibraryBrowse). From
 * 640px down a top-3 card puts its cover beside the label, title and author, as the board's
 * `.m-t3` does. (Its 16px column gap loses to the card's own 12px gap there, so 12px it is.)
 */
export function Library({
  copy,
  items,
  tabs,
  papers,
  top3,
}: {
  copy: typeof LIBRARY_COPY;
  items: typeof LIBRARY;
  tabs: typeof LIBRARY_TABS;
  papers: Paper[];
  top3: typeof TOP3;
}) {
  return (
    <section
      id="library"
      className="bg-white py-[80px] max-[640px]:pt-[48px] max-[640px]:pb-[56px]"
    >
      <div className="wrap flex flex-col gap-[40px]">
        <div className="g2 gap-y-[24px] gap-x-[56px] items-end">
          <div className="flex flex-col gap-[16px]">
            <h2 className={H2}>
              <RichText parts={copy.title} />
            </h2>
          </div>
          <p className="m-0 text-[16px] leading-[1.75] text-ap-body">
            <RichText parts={copy.intro} />
          </p>
        </div>

        <div className="flex flex-col gap-[16px]">
          <h3 className="m-0 font-serif font-medium text-[28px] leading-[1.25] text-ap-ink">
            {copy.top3}
          </h3>
          <ol className="top3 m-0 p-0 list-none">
            {top3.map(({ i, label }) => {
              const book = items.books[i]!;
              return (
                <li
                  key={i}
                  className="flex flex-col gap-[12px] p-[28px] rounded-[24px] bg-white border-2 border-ap-lilac max-[640px]:grid max-[640px]:grid-cols-[84px_minmax(0,1fr)] max-[640px]:gap-y-[4px] max-[640px]:p-[18px] max-[640px]:items-start"
                >
                  <div className="flex justify-between items-start gap-[12px] max-[640px]:[grid-column:1] max-[640px]:[grid-row:1/span_4]">
                    {book.cover ? (
                      <Image
                        className="w-[140px] h-[210px] object-cover rounded-[8px] bg-[#e4ddf3] shadow-[0_16px_30px_-12px_rgba(20,15,33,0.45)] max-[640px]:w-[84px] max-[640px]:h-[126px]"
                        src={book.cover}
                        alt={fill(copy.cover, { title: book.title })}
                        width={140}
                        height={210}
                      />
                    ) : null}
                  </div>
                  <span
                    className={`${TAG} mt-[6px] self-start bg-ap-lilac text-ap-plum max-[640px]:[grid-column:2] max-[640px]:mt-0 max-[640px]:justify-self-start`}
                  >
                    {label}
                  </span>
                  <span className="font-serif text-[22px] font-medium leading-[1.25] text-ap-ink max-[640px]:[grid-column:2] max-[640px]:text-[19px]">
                    {book.title}
                  </span>
                  <span className="text-[13px] text-ap-muted max-[640px]:[grid-column:2]">
                    {book.by}
                  </span>
                  <p className="m-0 text-[15px] leading-[1.6] text-ap-body max-[640px]:[grid-column:1/-1]">
                    {book.why}
                  </p>
                  <div className="mt-auto pt-[10px] border-t border-[#16102114] text-[13px] leading-[1.5] text-ap-ink max-[640px]:[grid-column:1/-1]">
                    <b>{copy.bestFor}</b> {book.best}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <h3 className="mt-[8px] mb-[-16px] mx-0 font-serif font-medium text-[24px] leading-[1.25] text-ap-ink">
          {copy.more}
        </h3>

        <LibraryBrowse
          copy={{
            tabsLabel: copy.tabsLabel,
            bestFor: copy.bestFor,
            cover: copy.cover,
            goTo: copy.goTo,
            bigNext: copy.bigNext,
            prev: copy.prev,
            next: copy.next,
            showing: copy.showing,
            dot: copy.dot,
            research: copy.research,
          }}
          items={items}
          tabs={tabs}
          papers={papers}
          skip={top3.length}
        />
      </div>
    </section>
  );
}
