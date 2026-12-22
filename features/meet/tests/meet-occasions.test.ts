import { describe, expect, it } from "vitest";
import { occasionFor } from "@features/meet/server/occasions";
import { greetingPrompt } from "@features/meet/server/agent";

// Invented people: this repository is public.
const team = [
  { name: "Ana Test", birthday: "03-15" },
  { name: "Ben Sample", started: "2024-12-19" },
  { name: "Cara Example", birthday: "12-19", started: "2026-12-19" },
];
const day = (iso: string) => new Date(iso + "T10:00:00+01:00");

describe("birthdays and work anniversaries in greetings (Eman, 17 and 19 Dec)", () => {
  it("knows it is someone's birthday, by full or first name, and never their age", () => {
    const line = occasionFor("Ana Test", day("2026-03-15"), team);
    expect(line).toMatch(/Ana/);
    expect(line).toMatch(/birthday/i);
    expect(occasionFor("Ana", day("2026-03-15"), team)).toBe(line);
    expect(line).not.toMatch(/\d/);
  });

  it("says nothing on any other day, or for someone it doesn't know", () => {
    expect(occasionFor("Ana Test", day("2026-03-16"), team)).toBeNull();
    expect(occasionFor("Dan Nobody", day("2026-03-15"), team)).toBeNull();
  });

  it("counts whole years at the company, and not the first day itself", () => {
    expect(occasionFor("Ben Sample", day("2026-12-19"), team)).toMatch(/2 years/);
    expect(occasionFor("Cara Example", day("2026-12-19"), team)).toMatch(/birthday/i);
    expect(occasionFor("Cara Example", day("2026-12-19"), team)).not.toMatch(/year/);
  });

  it("puts the wish into the hello", () => {
    const p = greetingPrompt("Ana Test", occasionFor("Ana Test", day("2026-03-15"), team));
    expect(p).toMatch(/birthday/i);
    expect(greetingPrompt("Ana Test")).not.toMatch(/birthday/i);
  });
});
