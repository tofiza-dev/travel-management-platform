/** ISO-3166 alpha-2 options for nationality / passport country / contact country. */
export const COUNTRIES: { code: string; name: string }[] = [
  ["BD", "Bangladesh"], ["IN", "India"], ["PK", "Pakistan"], ["NP", "Nepal"], ["LK", "Sri Lanka"],
  ["BT", "Bhutan"], ["MV", "Maldives"], ["MM", "Myanmar"], ["AE", "United Arab Emirates"],
  ["SA", "Saudi Arabia"], ["QA", "Qatar"], ["KW", "Kuwait"], ["OM", "Oman"], ["BH", "Bahrain"],
  ["MY", "Malaysia"], ["SG", "Singapore"], ["TH", "Thailand"], ["ID", "Indonesia"], ["PH", "Philippines"],
  ["VN", "Vietnam"], ["CN", "China"], ["HK", "Hong Kong"], ["JP", "Japan"], ["KR", "South Korea"],
  ["TR", "Türkiye"], ["EG", "Egypt"], ["JO", "Jordan"], ["LB", "Lebanon"], ["IQ", "Iraq"],
  ["GB", "United Kingdom"], ["IE", "Ireland"], ["FR", "France"], ["DE", "Germany"], ["IT", "Italy"],
  ["ES", "Spain"], ["NL", "Netherlands"], ["SE", "Sweden"], ["CH", "Switzerland"],
  ["US", "United States"], ["CA", "Canada"], ["AU", "Australia"], ["NZ", "New Zealand"],
  ["ZA", "South Africa"], ["NG", "Nigeria"], ["KE", "Kenya"],
].map(([code, name]) => ({ code, name }));
