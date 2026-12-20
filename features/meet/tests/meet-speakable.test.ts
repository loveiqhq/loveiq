import { describe, expect, it } from "vitest";
import { speakable } from "@features/meet/server/speakable";

describe("meet speakable: written text the way the voice should say it", () => {
  it("says money, percents and dates in words", () => {
    expect(speakable("We made €57.71 from 29 sales.")).toBe("We made 57 euros 71 from 29 sales.");
    expect(speakable("It costs €1.99, the report €29.")).toBe(
      "It costs 1 euro 99, the report 29 euros."
    );
    expect(speakable("Conversion was 29% on 2026-12-14.")).toBe(
      "Conversion was 29 percent on 14 December 2026."
    );
  });

  it("never reads a link aloud", () => {
    expect(speakable("See https://www.loveiq.org/admin/ap for more.")).toBe(
      "See the link in the chat for more."
    );
  });

  it("pronounces our words, plus any the team adds", () => {
    expect(speakable("LoveIQ's AP shows the KPI.")).toBe("Love I Q's A P shows the K P I.");
    expect(speakable("Ask Dželila.", { Dželila: "Jeh-lee-la" })).toBe("Ask Jeh-lee-la.");
  });

  it("says money, percents, dates and links in German and Bosnian too (20 Dec)", () => {
    expect(speakable("Wir haben €57.71 verdient, 12% mehr, am 2026-12-14.", {}, "de")).toBe(
      "Wir haben 57 Euro 71 verdient, 12 Prozent mehr, am 14. Dezember 2026."
    );
    expect(speakable("Prodali smo za €57.71, 12% više, 2026-11-03.", {}, "bs")).toBe(
      "Prodali smo za 57 eura 71, 12 posto više, 3. novembar 2026."
    );
    expect(speakable("Mehr unter https://www.loveiq.org/admin/ap.", {}, "de")).toBe(
      "Mehr unter dem Link im Chat."
    );
    expect(speakable("We made €57.71.", {}, "en")).toBe("We made 57 euros 71.");
  });
});
