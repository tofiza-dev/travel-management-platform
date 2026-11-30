/**
 * Airports offered by the search form. The supplier only needs the IATA code;
 * this list is the picker's vocabulary (domestic Bangladesh + the usual
 * international destinations). Typing any other valid 3-letter code also works.
 */
export interface AirportOption {
  code: string;
  city: string;
  name: string;
  country: string;
}

export const AIRPORTS: AirportOption[] = [
  { code: "DAC", city: "Dhaka", name: "Hazrat Shahjalal Intl.", country: "Bangladesh" },
  { code: "CGP", city: "Chattogram", name: "Shah Amanat Intl.", country: "Bangladesh" },
  { code: "CXB", city: "Cox's Bazar", name: "Cox's Bazar Airport", country: "Bangladesh" },
  { code: "ZYL", city: "Sylhet", name: "Osmani Intl.", country: "Bangladesh" },
  { code: "JSR", city: "Jashore", name: "Jashore Airport", country: "Bangladesh" },
  { code: "RJH", city: "Rajshahi", name: "Shah Makhdum Airport", country: "Bangladesh" },
  { code: "BZL", city: "Barishal", name: "Barishal Airport", country: "Bangladesh" },
  { code: "SPD", city: "Saidpur", name: "Saidpur Airport", country: "Bangladesh" },
  { code: "DXB", city: "Dubai", name: "Dubai Intl.", country: "UAE" },
  { code: "AUH", city: "Abu Dhabi", name: "Zayed Intl.", country: "UAE" },
  { code: "SHJ", city: "Sharjah", name: "Sharjah Intl.", country: "UAE" },
  { code: "DOH", city: "Doha", name: "Hamad Intl.", country: "Qatar" },
  { code: "RUH", city: "Riyadh", name: "King Khalid Intl.", country: "Saudi Arabia" },
  { code: "JED", city: "Jeddah", name: "King Abdulaziz Intl.", country: "Saudi Arabia" },
  { code: "DMM", city: "Dammam", name: "King Fahd Intl.", country: "Saudi Arabia" },
  { code: "MED", city: "Madinah", name: "Prince Mohammad Intl.", country: "Saudi Arabia" },
  { code: "KWI", city: "Kuwait", name: "Kuwait Intl.", country: "Kuwait" },
  { code: "MCT", city: "Muscat", name: "Muscat Intl.", country: "Oman" },
  { code: "BAH", city: "Bahrain", name: "Bahrain Intl.", country: "Bahrain" },
  { code: "SIN", city: "Singapore", name: "Changi", country: "Singapore" },
  { code: "KUL", city: "Kuala Lumpur", name: "Kuala Lumpur Intl.", country: "Malaysia" },
  { code: "BKK", city: "Bangkok", name: "Suvarnabhumi", country: "Thailand" },
  { code: "CCU", city: "Kolkata", name: "Netaji Subhas Chandra Bose Intl.", country: "India" },
  { code: "DEL", city: "Delhi", name: "Indira Gandhi Intl.", country: "India" },
  { code: "BOM", city: "Mumbai", name: "Chhatrapati Shivaji Intl.", country: "India" },
  { code: "MAA", city: "Chennai", name: "Chennai Intl.", country: "India" },
  { code: "KTM", city: "Kathmandu", name: "Tribhuvan Intl.", country: "Nepal" },
  { code: "CMB", city: "Colombo", name: "Bandaranaike Intl.", country: "Sri Lanka" },
  { code: "IST", city: "Istanbul", name: "Istanbul Airport", country: "Türkiye" },
  { code: "LHR", city: "London", name: "Heathrow", country: "United Kingdom" },
  { code: "JFK", city: "New York", name: "John F. Kennedy Intl.", country: "United States" },
  { code: "YYZ", city: "Toronto", name: "Pearson Intl.", country: "Canada" },
  { code: "HKG", city: "Hong Kong", name: "Hong Kong Intl.", country: "Hong Kong" },
  { code: "CAN", city: "Guangzhou", name: "Baiyun Intl.", country: "China" },
];

const BY_CODE = new Map(AIRPORTS.map((a) => [a.code, a]));

export const airportByCode = (code: string) => BY_CODE.get(code.toUpperCase());

export const airportLabel = (a: AirportOption) => `${a.city} (${a.code})`;

/** Free text → IATA code, or "" when it does not identify an airport. */
export function resolveAirportCode(text: string): string {
  const t = text.trim();
  if (!t) return "";
  const paren = /\(([A-Za-z]{3})\)\s*$/.exec(t);
  if (paren) return paren[1].toUpperCase();
  if (/^[A-Za-z]{3}$/.test(t)) return t.toUpperCase();
  const lower = t.toLowerCase();
  return AIRPORTS.find((a) => a.city.toLowerCase() === lower)?.code ?? "";
}

export function searchAirports(query: string, limit = 7): AirportOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return AIRPORTS.slice(0, limit);
  const score = (a: AirportOption) => {
    if (a.code.toLowerCase() === q) return 0;
    if (a.city.toLowerCase().startsWith(q)) return 1;
    if (a.code.toLowerCase().startsWith(q)) return 2;
    if (`${a.city} ${a.name} ${a.country}`.toLowerCase().includes(q)) return 3;
    return 9;
  };
  return AIRPORTS.map((a) => [a, score(a)] as const)
    .filter(([, s]) => s < 9)
    .sort((x, y) => x[1] - y[1])
    .slice(0, limit)
    .map(([a]) => a);
}
