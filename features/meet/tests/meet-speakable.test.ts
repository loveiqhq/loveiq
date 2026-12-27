import { describe, expect, it } from "vitest";
import { speakable, deutsch } from "@features/meet/server/speakable";

describe("meet speakable: written text the way the voice should say it", () => {
  it("says money, percents and dates in words", () => {
    expect(speakable("We made €57.71 from 29 sales.")).toBe("We made 57 euros 71 from 29 sales.");
    // "EUR 0" was heard as "ear zero" (25 Dec)
    expect(speakable("From EUR 0 to EUR 1,029.")).toBe("From zero euros to 1,029 euros.");
    // "0 euros" came out as "yo-yuros" (Meet's captions, 24 Dec)
    expect(speakable("€0, €0.00, €0.50 or €0.01?")).toBe(
      "zero euros, zero euros, 50 cents or 1 cent?"
    );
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
      "Wir haben siebenundfünfzig Euro einundsiebzig verdient, 12 Prozent mehr, am 14. Dezember 2026."
    );
    expect(speakable("Prodali smo za €57.71, 12% više, 2026-11-03.", {}, "bs")).toBe(
      "Prodali smo za 57 eura i 71 cent, 12 posto više, 3. novembar 2026."
    );
    expect(speakable("Mehr unter https://www.loveiq.org/admin/ap.", {}, "de")).toBe(
      "Mehr unter dem Link im Chat."
    );
    expect(speakable("We made €57.71.", {}, "en")).toBe("We made 57 euros 71.");
  });
});

describe("meet speakable: amounts as a German or Bosnian answer writes them (20 Dec round trip)", () => {
  it("says a comma-decimal amount in euros, which the voice garbled", () => {
    // "57,71 Euro" came back from speech-to-text as "7 Euro"
    expect(speakable("Es waren 29 Verkäufe für 57,71 Euro.", {}, "de")).toBe(
      "Es waren 29 Verkäufe für siebenundfünfzig Euro einundsiebzig."
    );
    expect(speakable("Prodali smo 29 izvještaja za 57,71 eura.", {}, "bs")).toBe(
      "Prodali smo 29 izvještaja za 57 eura i 71 cent."
    );
    expect(speakable("Das sind 1,99 € pro Freischaltung.", {}, "de")).toBe(
      "Das sind ein Euro neunundneunzig pro Freischaltung."
    );
  });

  it("says EUR amounts as it says €", () => {
    expect(speakable("All 29 were the EUR 1.99 unlock.")).toBe("All 29 were the 1 euro 99 unlock.");
  });

  it("keeps the team's spellings for the English voice", () => {
    const pron = { Dželila: "Jeh-lee-la" };
    expect(speakable("Dželila owns it.", pron, "en")).toBe("Jeh-lee-la owns it.");
    expect(speakable("Dželila je vlasnica.", pron, "bs")).toBe("Dželila je vlasnica.");
  });
});

describe("meet speakable: German numbers as words, which the German voice says right (20 Dec)", () => {
  it("writes whole numbers in German", () => {
    expect([16, 21, 30, 57, 99, 101, 1384].map(deutsch)).toEqual([
      "sechzehn",
      "einundzwanzig",
      "dreißig",
      "siebenundfünfzig",
      "neunundneunzig",
      "einhunderteins",
      "eintausenddreihundertvierundachtzig",
    ]);
  });

  it("says German thousands and decimal percents in words", () => {
    expect(speakable("Der Umsatz lag bei 1.384,97 €.", {}, "de")).toBe(
      "Der Umsatz lag bei eintausenddreihundertvierundachtzig Euro siebenundneunzig."
    );
    expect(speakable("Die Rate lag bei 9,7 %.", {}, "de")).toBe(
      "Die Rate lag bei neun Komma sieben Prozent."
    );
  });
});
