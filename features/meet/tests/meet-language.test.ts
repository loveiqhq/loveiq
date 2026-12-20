import { describe, expect, it } from "vitest";
import { parseAddress } from "../server/addressing";
import { languageWord, meetingLanguage, toLatin } from "../server/language";

const NAMES = ["jarvis", "dzarvis"];

describe("meet language: German and Bosnian (20 Dec)", () => {
  it("reads Meet's Serbian captions in Latin letters", () => {
    expect(toLatin("Џарвис, колико смо извештаја продали?")).toBe(
      "Džarvis, koliko smo izveštaja prodali?"
    );
    expect(toLatin("Љубав и њега, Ђорђе, ћуприја, чаша, шума, жена")).toBe(
      "Ljubav i njega, Đorđe, ćuprija, čaša, šuma, žena"
    );
    expect(toLatin("Koliko smo prodali?")).toBe("Koliko smo prodali?");
  });

  it("takes a meeting's language only from an explicit mark in its title", () => {
    expect(meetingLanguage("LoveIQ Sync [DE]")).toBe("de");
    expect(meetingLanguage("Wochenplanung auf Deutsch")).toBe("de");
    expect(meetingLanguage("Sastanak tima (BS)")).toBe("bs");
    expect(meetingLanguage("Sedmični sastanak na bosanskom")).toBe("bs");
    expect(meetingLanguage("LoveIQ Sync")).toBeNull();
    expect(meetingLanguage("Review of the German landing page")).toBeNull();
  });

  it("knows each language by its English, German and Bosnian names", () => {
    expect(["German", "Deutsch", "njemački"].map(languageWord)).toEqual(["de", "de", "de"]);
    expect(["Bosnian", "bosanski", "Serbian"].map(languageWord)).toEqual(["bs", "bs", "bs"]);
    expect(["English", "Englisch", "engleski"].map(languageWord)).toEqual(["en", "en", "en"]);
    expect(languageWord("pricing")).toBeNull();
  });

  it("hears 'Jarvis, German' and its German and Bosnian forms as a switch", () => {
    const lang = (t: string) => parseAddress(t, NAMES);
    expect(lang("Jarvis, German please.")).toMatchObject({
      command: { kind: "language", lang: "de" },
    });
    expect(lang("Jarvis, auf Deutsch bitte.")).toMatchObject({
      command: { kind: "language", lang: "de" },
    });
    expect(lang("Džarvis, na bosanskom molim te.")).toMatchObject({
      command: { kind: "language", lang: "bs" },
    });
    expect(lang("Jarvis, switch to Bosnian.")).toMatchObject({
      command: { kind: "language", lang: "bs" },
    });
    expect(lang("Jarvis, back to English.")).toMatchObject({
      command: { kind: "language", lang: "en" },
    });
    const q = lang("Jarvis, how do you say thanks in German?");
    expect(q).toMatchObject({ addressed: true, request: "how do you say thanks in German?" });
    expect(q).not.toHaveProperty("command");
  });

  it("knows its name the way German and Bosnian captions write it", () => {
    expect(parseAddress("Džarvise, koliko smo prodali?", NAMES)).toMatchObject({
      addressed: true,
      request: "koliko smo prodali?",
    });
    expect(parseAddress("Hallo Jarvis, wie viele Berichte?", NAMES)).toMatchObject({
      addressed: true,
      request: "wie viele Berichte?",
    });
    expect(parseAddress("Zdravo Džarvis, kako si?", NAMES)).toMatchObject({ addressed: true });
  });

  it("does not take an English 'Also Jarvis …' remark as a request (review)", () => {
    expect(parseAddress("Also Jarvis keeps the transcript, right?", NAMES)).toEqual({
      addressed: false,
    });
  });

  it("pauses and goes on with German and Bosnian commands too", () => {
    expect(parseAddress("Jarvis, stopp.", NAMES)).toMatchObject({ command: { kind: "pause" } });
    expect(parseAddress("Džarvis, stani.", NAMES)).toMatchObject({ command: { kind: "pause" } });
    expect(parseAddress("Jarvis, weiter.", NAMES)).toMatchObject({ command: { kind: "resume" } });
    expect(parseAddress("Džarvis, ponovi.", NAMES)).toMatchObject({ command: { kind: "repeat" } });
  });
});
