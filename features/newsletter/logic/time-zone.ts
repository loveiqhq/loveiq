/**
 * A newsletter reader's time zone, from the two answers the survey already asks: the country
 * (15001) and the ZIP or postal code (15002). Emails 2 to 6 go out at 10:00 or 20:00 in it
 * (the timing test on Mark's "Send sequence and timing" board).
 *
 * A country's zone is its most populous one. The United States, Canada and Australia span
 * several, so their postcodes pick one: ZIP prefixes by state, a Canadian code's first letter
 * by province, an Australian postcode's first digit by state.
 * ponytail: a state split by a zone line (Florida's panhandle, west Kentucky, west Texas, the
 * Dakotas) takes its larger side, an hour off for the rest; a zip-to-zone table if that matters.
 */

/** No country (or one not in the survey's list): the middle of the four mainland US zones, where most readers live. */
export const DEFAULT_TIME_ZONE = "America/Chicago";

/** US ZIP code prefixes (first three digits) to zones, by state. */
const US_ZIP_ZONES: ReadonlyArray<readonly [number, number, string]> = [
  [5, 5, "America/New_York"],
  [6, 9, "America/Puerto_Rico"],
  [10, 349, "America/New_York"],
  [350, 372, "America/Chicago"],
  [373, 374, "America/New_York"],
  [375, 375, "America/Chicago"],
  [376, 379, "America/New_York"],
  [380, 397, "America/Chicago"],
  [398, 399, "America/New_York"],
  [400, 459, "America/New_York"],
  [460, 479, "America/Indiana/Indianapolis"],
  [480, 499, "America/Detroit"],
  [500, 589, "America/Chicago"],
  [590, 599, "America/Denver"],
  [600, 797, "America/Chicago"],
  [798, 816, "America/Denver"],
  [820, 831, "America/Denver"],
  [832, 838, "America/Boise"],
  [840, 847, "America/Denver"],
  [850, 865, "America/Phoenix"],
  [870, 885, "America/Denver"],
  [889, 961, "America/Los_Angeles"],
  [967, 968, "Pacific/Honolulu"],
  [969, 969, "Pacific/Guam"],
  [970, 994, "America/Los_Angeles"],
  [995, 999, "America/Anchorage"],
];

/** A Canadian postal code's first letter is its province. */
const CA_ZONES: Record<string, string> = {
  A: "America/St_Johns",
  B: "America/Halifax",
  C: "America/Halifax",
  E: "America/Moncton",
  G: "America/Toronto",
  H: "America/Toronto",
  J: "America/Toronto",
  K: "America/Toronto",
  L: "America/Toronto",
  M: "America/Toronto",
  N: "America/Toronto",
  P: "America/Toronto",
  R: "America/Winnipeg",
  S: "America/Regina",
  T: "America/Edmonton",
  V: "America/Vancouver",
  X: "America/Edmonton",
  Y: "America/Whitehorse",
};

/** An Australian postcode's first digit is its state (02xx is the ACT, 0 otherwise the NT). */
const AU_ZONES: Record<string, string> = {
  "0": "Australia/Darwin",
  "2": "Australia/Sydney",
  "3": "Australia/Melbourne",
  "4": "Australia/Brisbane",
  "5": "Australia/Adelaide",
  "6": "Australia/Perth",
  "7": "Australia/Hobart",
  "8": "Australia/Melbourne",
  "9": "Australia/Perth",
};

/** Each country in the survey's list (data/countries.ts) to its most populous zone (zone.tab). */
export const COUNTRY_ZONES: Record<string, string> = {
  Afghanistan: "Asia/Kabul",
  Albania: "Europe/Tirane",
  Algeria: "Africa/Algiers",
  Andorra: "Europe/Andorra",
  Angola: "Africa/Luanda",
  "Antigua and Barbuda": "America/Antigua",
  Argentina: "America/Argentina/Buenos_Aires",
  Armenia: "Asia/Yerevan",
  Australia: "Australia/Sydney",
  Austria: "Europe/Vienna",
  Azerbaijan: "Asia/Baku",
  Bahamas: "America/Nassau",
  Bahrain: "Asia/Bahrain",
  Bangladesh: "Asia/Dhaka",
  Barbados: "America/Barbados",
  Belarus: "Europe/Minsk",
  Belgium: "Europe/Brussels",
  Belize: "America/Belize",
  Benin: "Africa/Porto-Novo",
  Bhutan: "Asia/Thimphu",
  Bolivia: "America/La_Paz",
  "Bosnia and Herzegovina": "Europe/Sarajevo",
  Botswana: "Africa/Gaborone",
  Brazil: "America/Sao_Paulo",
  Brunei: "Asia/Brunei",
  Bulgaria: "Europe/Sofia",
  "Burkina Faso": "Africa/Ouagadougou",
  Burundi: "Africa/Bujumbura",
  "Cabo Verde": "Atlantic/Cape_Verde",
  Cambodia: "Asia/Phnom_Penh",
  Cameroon: "Africa/Douala",
  Canada: "America/Toronto",
  "Central African Republic": "Africa/Bangui",
  Chad: "Africa/Ndjamena",
  Chile: "America/Santiago",
  China: "Asia/Shanghai",
  Colombia: "America/Bogota",
  Comoros: "Indian/Comoro",
  Congo: "Africa/Brazzaville",
  "Costa Rica": "America/Costa_Rica",
  Croatia: "Europe/Zagreb",
  Cuba: "America/Havana",
  Cyprus: "Asia/Nicosia",
  "Czech Republic": "Europe/Prague",
  "Democratic Republic of the Congo": "Africa/Kinshasa",
  Denmark: "Europe/Copenhagen",
  Djibouti: "Africa/Djibouti",
  Dominica: "America/Dominica",
  "Dominican Republic": "America/Santo_Domingo",
  "East Timor": "Asia/Dili",
  Ecuador: "America/Guayaquil",
  Egypt: "Africa/Cairo",
  "El Salvador": "America/El_Salvador",
  "Equatorial Guinea": "Africa/Malabo",
  Eritrea: "Africa/Asmara",
  Estonia: "Europe/Tallinn",
  Eswatini: "Africa/Mbabane",
  Ethiopia: "Africa/Addis_Ababa",
  Fiji: "Pacific/Fiji",
  Finland: "Europe/Helsinki",
  France: "Europe/Paris",
  Gabon: "Africa/Libreville",
  Gambia: "Africa/Banjul",
  Georgia: "Asia/Tbilisi",
  Germany: "Europe/Berlin",
  Ghana: "Africa/Accra",
  Greece: "Europe/Athens",
  Grenada: "America/Grenada",
  Guatemala: "America/Guatemala",
  Guinea: "Africa/Conakry",
  "Guinea-Bissau": "Africa/Bissau",
  Guyana: "America/Guyana",
  Haiti: "America/Port-au-Prince",
  Honduras: "America/Tegucigalpa",
  "Hong Kong": "Asia/Hong_Kong",
  Hungary: "Europe/Budapest",
  Iceland: "Atlantic/Reykjavik",
  India: "Asia/Kolkata",
  Indonesia: "Asia/Jakarta",
  Iran: "Asia/Tehran",
  Iraq: "Asia/Baghdad",
  Ireland: "Europe/Dublin",
  Israel: "Asia/Jerusalem",
  Italy: "Europe/Rome",
  "Ivory Coast": "Africa/Abidjan",
  Jamaica: "America/Jamaica",
  Japan: "Asia/Tokyo",
  Jordan: "Asia/Amman",
  Kazakhstan: "Asia/Almaty",
  Kenya: "Africa/Nairobi",
  Kiribati: "Pacific/Tarawa",
  Kosovo: "Europe/Belgrade",
  Kuwait: "Asia/Kuwait",
  Kyrgyzstan: "Asia/Bishkek",
  Laos: "Asia/Vientiane",
  Latvia: "Europe/Riga",
  Lebanon: "Asia/Beirut",
  Lesotho: "Africa/Maseru",
  Liberia: "Africa/Monrovia",
  Libya: "Africa/Tripoli",
  Liechtenstein: "Europe/Vaduz",
  Lithuania: "Europe/Vilnius",
  Luxembourg: "Europe/Luxembourg",
  Macau: "Asia/Macau",
  Madagascar: "Indian/Antananarivo",
  Malawi: "Africa/Blantyre",
  Malaysia: "Asia/Kuala_Lumpur",
  Maldives: "Indian/Maldives",
  Mali: "Africa/Bamako",
  Malta: "Europe/Malta",
  "Marshall Islands": "Pacific/Majuro",
  Mauritania: "Africa/Nouakchott",
  Mauritius: "Indian/Mauritius",
  Mexico: "America/Mexico_City",
  Micronesia: "Pacific/Pohnpei",
  Moldova: "Europe/Chisinau",
  Monaco: "Europe/Monaco",
  Mongolia: "Asia/Ulaanbaatar",
  Montenegro: "Europe/Podgorica",
  Morocco: "Africa/Casablanca",
  Mozambique: "Africa/Maputo",
  Myanmar: "Asia/Yangon",
  Namibia: "Africa/Windhoek",
  Nauru: "Pacific/Nauru",
  Nepal: "Asia/Kathmandu",
  Netherlands: "Europe/Amsterdam",
  "New Zealand": "Pacific/Auckland",
  Nicaragua: "America/Managua",
  Niger: "Africa/Niamey",
  Nigeria: "Africa/Lagos",
  "North Korea": "Asia/Pyongyang",
  "North Macedonia": "Europe/Skopje",
  Norway: "Europe/Oslo",
  Oman: "Asia/Muscat",
  Pakistan: "Asia/Karachi",
  Palau: "Pacific/Palau",
  Palestine: "Asia/Gaza",
  Panama: "America/Panama",
  "Papua New Guinea": "Pacific/Port_Moresby",
  Paraguay: "America/Asuncion",
  Peru: "America/Lima",
  Philippines: "Asia/Manila",
  Poland: "Europe/Warsaw",
  Portugal: "Europe/Lisbon",
  "Puerto Rico": "America/Puerto_Rico",
  Qatar: "Asia/Qatar",
  Romania: "Europe/Bucharest",
  Russia: "Europe/Moscow",
  Rwanda: "Africa/Kigali",
  "Saint Kitts and Nevis": "America/St_Kitts",
  "Saint Lucia": "America/St_Lucia",
  "Saint Vincent and the Grenadines": "America/St_Vincent",
  Samoa: "Pacific/Apia",
  "San Marino": "Europe/San_Marino",
  "Sao Tome and Principe": "Africa/Sao_Tome",
  "Saudi Arabia": "Asia/Riyadh",
  Senegal: "Africa/Dakar",
  Serbia: "Europe/Belgrade",
  Seychelles: "Indian/Mahe",
  "Sierra Leone": "Africa/Freetown",
  Singapore: "Asia/Singapore",
  Slovakia: "Europe/Bratislava",
  Slovenia: "Europe/Ljubljana",
  "Solomon Islands": "Pacific/Guadalcanal",
  Somalia: "Africa/Mogadishu",
  "South Africa": "Africa/Johannesburg",
  "South Korea": "Asia/Seoul",
  "South Sudan": "Africa/Juba",
  Spain: "Europe/Madrid",
  "Sri Lanka": "Asia/Colombo",
  Sudan: "Africa/Khartoum",
  Suriname: "America/Paramaribo",
  Sweden: "Europe/Stockholm",
  Switzerland: "Europe/Zurich",
  Syria: "Asia/Damascus",
  Taiwan: "Asia/Taipei",
  Tajikistan: "Asia/Dushanbe",
  Tanzania: "Africa/Dar_es_Salaam",
  Thailand: "Asia/Bangkok",
  Togo: "Africa/Lome",
  Tonga: "Pacific/Tongatapu",
  "Trinidad and Tobago": "America/Port_of_Spain",
  Tunisia: "Africa/Tunis",
  Turkey: "Europe/Istanbul",
  Turkmenistan: "Asia/Ashgabat",
  Tuvalu: "Pacific/Funafuti",
  Uganda: "Africa/Kampala",
  Ukraine: "Europe/Kyiv",
  "United Arab Emirates": "Asia/Dubai",
  "United Kingdom": "Europe/London",
  "United States": "America/Chicago",
  Uruguay: "America/Montevideo",
  Uzbekistan: "Asia/Tashkent",
  Vanuatu: "Pacific/Efate",
  "Vatican City": "Europe/Vatican",
  Venezuela: "America/Caracas",
  Vietnam: "Asia/Ho_Chi_Minh",
  Yemen: "Asia/Aden",
  Zambia: "Africa/Lusaka",
  Zimbabwe: "Africa/Harare",
};

function usZone(postal: string): string | null {
  const m = /^(\d{3})\d{2}(?:-?\d{4})?$/.exec(postal);
  if (!m) return null;
  const prefix = Number(m[1]);
  return US_ZIP_ZONES.find(([from, to]) => prefix >= from && prefix <= to)?.[2] ?? null;
}

function caZone(postal: string): string | null {
  const m = /^([A-Za-z])\d[A-Za-z]/.exec(postal);
  return m ? (CA_ZONES[m[1]!.toUpperCase()] ?? null) : null;
}

function auZone(postal: string): string | null {
  if (!/^\d{4}$/.test(postal)) return null;
  if (postal.startsWith("02")) return "Australia/Sydney";
  return AU_ZONES[postal[0]!] ?? null;
}

export function timeZoneFor(
  country: string | null | undefined,
  postal: string | null | undefined
): string {
  const name = country?.trim() ?? "";
  const code = (postal ?? "").replace(/\s+/g, "");
  const byPostcode =
    name === "United States"
      ? usZone(code)
      : name === "Canada"
        ? caZone(code)
        : name === "Australia"
          ? auZone(code)
          : null;
  return byPostcode ?? COUNTRY_ZONES[name] ?? DEFAULT_TIME_ZONE;
}
