import { describe, expect, it } from "vitest";
import { COUNTRY_ZONES, DEFAULT_TIME_ZONE, timeZoneFor } from "../logic/time-zone";
import { COUNTRIES } from "@/data/countries";
import { isTimeZone } from "../logic/schedule";

describe("timeZoneFor", () => {
  it("knows a real zone for every country the survey offers", () => {
    for (const c of COUNTRIES) {
      expect(COUNTRY_ZONES[c], c).toBeTruthy();
      expect(isTimeZone(COUNTRY_ZONES[c]!), c).toBe(true);
    }
  });

  it("reads a US ZIP by its state", () => {
    expect(timeZoneFor("United States", "10001")).toBe("America/New_York");
    expect(timeZoneFor("United States", "60614")).toBe("America/Chicago");
    expect(timeZoneFor("United States", "80202")).toBe("America/Denver");
    expect(timeZoneFor("United States", "85001")).toBe("America/Phoenix");
    expect(timeZoneFor("United States", "94103-1234")).toBe("America/Los_Angeles");
    expect(timeZoneFor("United States", "96813")).toBe("Pacific/Honolulu");
    expect(timeZoneFor("United States", "99501")).toBe("America/Anchorage");
    expect(timeZoneFor("United States", " 37201 ")).toBe("America/Chicago");
    expect(timeZoneFor("United States", "37902")).toBe("America/New_York");
  });

  it("reads Canadian and Australian postcodes by province and state", () => {
    expect(timeZoneFor("Canada", "M5V 2T6")).toBe("America/Toronto");
    expect(timeZoneFor("Canada", "v6b1a1")).toBe("America/Vancouver");
    expect(timeZoneFor("Canada", "T2P")).toBe("America/Edmonton");
    expect(timeZoneFor("Australia", "2000")).toBe("Australia/Sydney");
    expect(timeZoneFor("Australia", "6000")).toBe("Australia/Perth");
    expect(timeZoneFor("Australia", "0800")).toBe("Australia/Darwin");
    expect(timeZoneFor("Australia", "0200")).toBe("Australia/Sydney");
  });

  it("falls back to the country, then to the default", () => {
    expect(timeZoneFor("United States", "not a zip")).toBe("America/Chicago");
    expect(timeZoneFor("Canada", "")).toBe("America/Toronto");
    expect(timeZoneFor("Germany", "10115")).toBe("Europe/Berlin");
    expect(timeZoneFor("United Kingdom", "SW1A 1AA")).toBe("Europe/London");
    expect(timeZoneFor("India", null)).toBe("Asia/Kolkata");
    expect(timeZoneFor("Atlantis", "1")).toBe(DEFAULT_TIME_ZONE);
    expect(timeZoneFor(null, null)).toBe(DEFAULT_TIME_ZONE);
  });
});
