/**
 * Location tokens (spec 01 §10 q10). Tokens never contain commas:
 *   country  "us"                    (ISO 3166-1 alpha-2, lower case)
 *   region   "us-ca"                 (country + region code)
 *   city     "san-francisco-us"      (city slug + country)
 *   area     "europe" | "emea" | "apac" | "latam" | "north-america" | "asia" | "africa" | "oceania" | "middle-east"
 * A job carries every token of every location it lists; a user token matches when it is in that set.
 */
const COUNTRIES_RAW = `
us|United States|usa,u.s.,u.s.a.,united states of america,america,us|na
ca|Canada||na
mx|Mexico|méxico|latam
gb|United Kingdom|uk,u.k.,great britain,britain,england,scotland,wales,northern ireland|eu
ie|Ireland|republic of ireland|eu
de|Germany|deutschland|eu
fr|France||eu
es|Spain|españa|eu
pt|Portugal||eu
it|Italy|italia|eu
nl|Netherlands|the netherlands,holland|eu
be|Belgium||eu
lu|Luxembourg||eu
ch|Switzerland|schweiz,suisse|eu
at|Austria|österreich|eu
se|Sweden|sverige|eu
no|Norway|norge|eu
dk|Denmark|danmark|eu
fi|Finland|suomi|eu
is|Iceland||eu
pl|Poland|polska|eu
cz|Czech Republic|czechia|eu
sk|Slovakia||eu
hu|Hungary||eu
ro|Romania||eu
bg|Bulgaria||eu
gr|Greece||eu
hr|Croatia||eu
si|Slovenia||eu
rs|Serbia||eu
ba|Bosnia and Herzegovina|bosnia|eu
ua|Ukraine||eu
ee|Estonia||eu
lv|Latvia||eu
lt|Lithuania||eu
cy|Cyprus||eu
mt|Malta||eu
tr|Turkey|türkiye,turkiye|me
il|Israel||me
ae|United Arab Emirates|uae,emirates|me
sa|Saudi Arabia|ksa|me
qa|Qatar||me
kw|Kuwait||me
bh|Bahrain||me
om|Oman||me
jo|Jordan||me
lb|Lebanon||me
eg|Egypt||af
ma|Morocco||af
tn|Tunisia||af
dz|Algeria||af
ng|Nigeria||af
gh|Ghana||af
ke|Kenya||af
za|South Africa||af
et|Ethiopia||af
rw|Rwanda||af
ug|Uganda||af
tz|Tanzania||af
in|India|bharat|as
pk|Pakistan||as
bd|Bangladesh||as
lk|Sri Lanka||as
np|Nepal||as
cn|China|prc,mainland china|as
hk|Hong Kong|hong kong sar|as
tw|Taiwan||as
jp|Japan||as
kr|South Korea|korea,republic of korea|as
sg|Singapore||as
my|Malaysia||as
th|Thailand||as
vn|Vietnam|viet nam|as
ph|Philippines||as
id|Indonesia||as
kh|Cambodia||as
au|Australia||oc
nz|New Zealand|aotearoa|oc
br|Brazil|brasil|latam
ar|Argentina||latam
cl|Chile||latam
co|Colombia||latam
pe|Peru|perú|latam
uy|Uruguay||latam
ec|Ecuador||latam
ve|Venezuela||latam
bo|Bolivia||latam
py|Paraguay||latam
cr|Costa Rica||latam
pa|Panama||latam
gt|Guatemala||latam
do|Dominican Republic||latam
pr|Puerto Rico||latam
jm|Jamaica||latam
sv|El Salvador||latam
hn|Honduras||latam
ni|Nicaragua||latam
kz|Kazakhstan||as
ge|Georgia (country)|sakartvelo|eu
am|Armenia||eu
az|Azerbaijan||as
ru|Russia|russian federation|eu
by|Belarus||eu
md|Moldova||eu
al|Albania||eu
mk|North Macedonia|macedonia|eu
me|Montenegro||eu
`;
const REGIONS_RAW = `
us|AL|Alabama
us|AK|Alaska
us|AZ|Arizona
us|AR|Arkansas
us|CA|California
us|CO|Colorado
us|CT|Connecticut
us|DE|Delaware
us|DC|District of Columbia|washington dc,washington d.c.,d.c.
us|FL|Florida
us|GA|Georgia
us|HI|Hawaii
us|ID|Idaho
us|IL|Illinois
us|IN|Indiana
us|IA|Iowa
us|KS|Kansas
us|KY|Kentucky
us|LA|Louisiana
us|ME|Maine
us|MD|Maryland
us|MA|Massachusetts
us|MI|Michigan
us|MN|Minnesota
us|MS|Mississippi
us|MO|Missouri
us|MT|Montana
us|NE|Nebraska
us|NV|Nevada
us|NH|New Hampshire
us|NJ|New Jersey
us|NM|New Mexico
us|NY|New York|new york state
us|NC|North Carolina
us|ND|North Dakota
us|OH|Ohio
us|OK|Oklahoma
us|OR|Oregon
us|PA|Pennsylvania
us|RI|Rhode Island
us|SC|South Carolina
us|SD|South Dakota
us|TN|Tennessee
us|TX|Texas
us|UT|Utah
us|VT|Vermont
us|VA|Virginia
us|WA|Washington|washington state
us|WV|West Virginia
us|WI|Wisconsin
us|WY|Wyoming
ca|AB|Alberta
ca|BC|British Columbia
ca|MB|Manitoba
ca|NB|New Brunswick
ca|NL|Newfoundland and Labrador
ca|NS|Nova Scotia
ca|ON|Ontario
ca|PE|Prince Edward Island
ca|QC|Quebec|québec
ca|SK|Saskatchewan
au|NSW|New South Wales
au|VIC|Victoria
au|QLD|Queensland
au|WA|Western Australia
au|SA|South Australia
au|TAS|Tasmania
au|ACT|Australian Capital Territory
in|KA|Karnataka
in|MH|Maharashtra
in|TN|Tamil Nadu
in|TG|Telangana|telangana
in|DL|Delhi|new delhi,ncr,delhi ncr
in|HR|Haryana
in|UP|Uttar Pradesh
in|GJ|Gujarat
in|WB|West Bengal
in|KL|Kerala
gb|ENG|England
gb|SCT|Scotland
gb|WLS|Wales
gb|NIR|Northern Ireland
de|BY|Bavaria|bayern
de|BE|Berlin (state)
de|NW|North Rhine-Westphalia|nordrhein-westfalen,nrw
de|BW|Baden-Württemberg|baden-wurttemberg
`;
// name|country|region|aliases
const CITIES_RAW = `
New York|us|NY|nyc,new york city,manhattan,brooklyn,new york ny
San Francisco|us|CA|sf,san francisco bay area,bay area,sf bay area
Los Angeles|us|CA|la,santa monica,culver city
San Jose|us|CA|
Palo Alto|us|CA|
Mountain View|us|CA|
Sunnyvale|us|CA|
Menlo Park|us|CA|
Redwood City|us|CA|
San Mateo|us|CA|
Santa Clara|us|CA|
Oakland|us|CA|
Berkeley|us|CA|
San Diego|us|CA|
Irvine|us|CA|
Sacramento|us|CA|
Seattle|us|WA|
Bellevue|us|WA|
Redmond|us|WA|
Kirkland|us|WA|
Portland|us|OR|
Austin|us|TX|
Dallas|us|TX|dallas-fort worth,dfw
Houston|us|TX|
San Antonio|us|TX|
Fort Worth|us|TX|
Plano|us|TX|
Denver|us|CO|
Boulder|us|CO|
Phoenix|us|AZ|
Scottsdale|us|AZ|
Tempe|us|AZ|
Salt Lake City|us|UT|slc
Lehi|us|UT|
Las Vegas|us|NV|
Chicago|us|IL|
Minneapolis|us|MN|
Detroit|us|MI|
Ann Arbor|us|MI|
Columbus|us|OH|
Cleveland|us|OH|
Cincinnati|us|OH|
Indianapolis|us|IN|
Milwaukee|us|WI|
Madison|us|WI|
St. Louis|us|MO|saint louis,st louis
Kansas City|us|MO|
Nashville|us|TN|
Atlanta|us|GA|
Miami|us|FL|
Tampa|us|FL|
Orlando|us|FL|
Jacksonville|us|FL|
Charlotte|us|NC|
Raleigh|us|NC|research triangle,durham
Boston|us|MA|cambridge ma,somerville
Philadelphia|us|PA|philly
Pittsburgh|us|PA|
Washington|us|DC|washington dc,washington d.c.,dc
Arlington|us|VA|
Reston|us|VA|
Baltimore|us|MD|
Jersey City|us|NJ|
Newark|us|NJ|
Hoboken|us|NJ|
Stamford|us|CT|
New Haven|us|CT|
Providence|us|RI|
Honolulu|us|HI|
Anchorage|us|AK|
Toronto|ca|ON|gta
Vancouver|ca|BC|
Montreal|ca|QC|montréal
Ottawa|ca|ON|
Calgary|ca|AB|
Edmonton|ca|AB|
Waterloo|ca|ON|kitchener
Mexico City|mx||cdmx,ciudad de méxico,ciudad de mexico
Guadalajara|mx||
Monterrey|mx||
London|gb|ENG|greater london,city of london
Manchester|gb|ENG|
Edinburgh|gb|SCT|
Glasgow|gb|SCT|
Bristol|gb|ENG|
Cambridge|gb|ENG|
Oxford|gb|ENG|
Birmingham|gb|ENG|
Leeds|gb|ENG|
Belfast|gb|NIR|
Cardiff|gb|WLS|
Dublin|ie||
Cork|ie||
Berlin|de||
Munich|de|BY|münchen,munchen
Hamburg|de||
Frankfurt|de||frankfurt am main
Cologne|de|NW|köln,koln
Düsseldorf|de|NW|dusseldorf
Stuttgart|de|BW|
Paris|fr||île-de-france,ile-de-france
Lyon|fr||
Toulouse|fr||
Marseille|fr||
Madrid|es||
Barcelona|es||
Valencia|es||
Lisbon|pt||lisboa
Porto|pt||
Milan|it||milano
Rome|it||roma
Turin|it||torino
Amsterdam|nl||
Rotterdam|nl||
Utrecht|nl||
The Hague|nl||den haag
Eindhoven|nl||
Brussels|be||bruxelles,brussel
Antwerp|be||
Zurich|ch||zürich
Geneva|ch||genève
Basel|ch||
Vienna|at||wien
Stockholm|se||
Gothenburg|se||göteborg
Oslo|no||
Copenhagen|dk||københavn
Helsinki|fi||
Warsaw|pl||warszawa
Krakow|pl||kraków
Wroclaw|pl||wrocław
Prague|cz||praha
Budapest|hu||
Bucharest|ro||bucurești
Cluj-Napoca|ro||cluj
Sofia|bg||
Athens|gr||
Zagreb|hr||
Belgrade|rs||beograd
Kyiv|ua||kiev
Tallinn|ee||
Riga|lv||
Vilnius|lt||
Istanbul|tr||
Tel Aviv|il||tel aviv-yafo,tel-aviv
Jerusalem|il||
Haifa|il||
Dubai|ae||
Abu Dhabi|ae||
Riyadh|sa||
Doha|qa||
Cairo|eg||
Lagos|ng||
Nairobi|ke||
Cape Town|za||
Johannesburg|za||
Bengaluru|in|KA|bangalore,bengaluru urban
Mumbai|in|MH|bombay
Pune|in|MH|
Hyderabad|in|TG|
Chennai|in|TN|madras
New Delhi|in|DL|delhi
Gurugram|in|HR|gurgaon
Noida|in|UP|
Kolkata|in|WB|calcutta
Ahmedabad|in|GJ|
Kochi|in|KL|cochin
Karachi|pk||
Lahore|pk||
Dhaka|bd||
Colombo|lk||
Beijing|cn||
Shanghai|cn||
Shenzhen|cn||
Hangzhou|cn||
Guangzhou|cn||
Hong Kong|hk||
Taipei|tw||
Hsinchu|tw||
Tokyo|jp||
Osaka|jp||
Seoul|kr||
Singapore|sg||
Kuala Lumpur|my||
Bangkok|th||
Ho Chi Minh City|vn||saigon,hcmc
Hanoi|vn||
Manila|ph||metro manila,makati,taguig
Jakarta|id||
Sydney|au|NSW|
Melbourne|au|VIC|
Brisbane|au|QLD|
Perth|au|WA|
Adelaide|au|SA|
Canberra|au|ACT|
Auckland|nz||
Wellington|nz||
São Paulo|br||sao paulo
Rio de Janeiro|br||
Belo Horizonte|br||
Florianópolis|br||florianopolis
Buenos Aires|ar||
Santiago|cl||
Bogotá|co||bogota
Medellín|co||medellin
Lima|pe||
Montevideo|uy||
San José|cr||san jose costa rica
Panama City|pa||
`;
export const AREAS: Record<string, string> = { "north-america": "North America", latam: "Latin America", europe: "Europe", emea: "EMEA", apac: "APAC", asia: "Asia", africa: "Africa", oceania: "Oceania", "middle-east": "Middle East", americas: "Americas" };
const CONT_AREAS: Record<string, string[]> = { na: ["north-america", "americas"], latam: ["latam", "americas"], eu: ["europe", "emea"], me: ["middle-east", "emea"], af: ["africa", "emea"], as: ["asia", "apac"], oc: ["oceania", "apac"] };

export type Country = { code: string; name: string; aliases: string[]; areas: string[] };
export type Region = { country: string; code: string; name: string; token: string; aliases: string[] };
export type City = { name: string; country: string; region: string | null; token: string; aliases: string[] };
export const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const key = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export const COUNTRIES = new Map<string, Country>();
const countryByName = new Map<string, string>();
for (const l of COUNTRIES_RAW.trim().split("\n")) {
  const [code, name, aliases, cont] = l.split("|");
  const c: Country = { code: code!, name: name!.replace(/ \(country\)$/, ""), aliases: aliases ? aliases.split(",") : [], areas: CONT_AREAS[cont!] ?? [] };
  COUNTRIES.set(c.code, c);
  for (const n of [c.name, ...c.aliases]) countryByName.set(key(n), c.code);
}
countryByName.delete("georgia"); // the US state wins for a bare "Georgia"; the country needs "Georgia (country)"
export const REGIONS = new Map<string, Region>(); // token → region
const regionByCountry = new Map<string, Map<string, string>>(); // country → (name|code key → token)
for (const l of REGIONS_RAW.trim().split("\n")) {
  const [country, code, name, aliases] = l.split("|");
  const token = `${country}-${code!.toLowerCase()}`;
  const r: Region = { country: country!, code: code!, name: name!.replace(/ \(state\)$/, ""), token, aliases: aliases ? aliases.split(",") : [] };
  REGIONS.set(token, r);
  const m = regionByCountry.get(country!) ?? new Map(); regionByCountry.set(country!, m);
  for (const n of [r.name, ...r.aliases]) m.set(key(n), token);
  m.set(`#${code!.toLowerCase()}`, token);
}
export const CITIES = new Map<string, City>(); // token → city
const cityByName = new Map<string, string[]>(); // key → tokens
for (const l of CITIES_RAW.trim().split("\n")) {
  const [name, country, region, aliases] = l.split("|");
  const token = `${slug(name!)}-${country}`;
  const c: City = { name: name!, country: country!, region: region ? `${country}-${region.toLowerCase()}` : null, token, aliases: aliases ? aliases.split(",").filter(Boolean) : [] };
  CITIES.set(token, c);
  for (const n of [c.name, ...c.aliases]) { const k = key(n); cityByName.set(k, [...(cityByName.get(k) ?? []), token]); }
}

export type JobLocation = { raw: string; city: string | null; region: string | null; country: string | null; is_count?: boolean; remote?: boolean };

const REMOTE_RE = /\b(remote|anywhere|work from home|wfh|distributed|telecommute|virtual)\b/i;
const COUNT_RE = /^\s*(\d+|multiple|several|various)\s+(locations?|offices|sites)\s*$/i;
const AREA_WORDS: [RegExp, string][] = [[/\bemea\b/i, "emea"], [/\beurope\b|\beu\b/i, "europe"], [/\bapac\b|\basia[- ]pacific\b/i, "apac"], [/\blatam\b|\blatin america\b/i, "latam"], [/\bnorth america\b|\bnamer\b|\bna\b/i, "north-america"], [/\bamericas\b/i, "americas"], [/\basia\b/i, "asia"], [/\bafrica\b/i, "africa"], [/\bmiddle east\b|\bmena\b/i, "middle-east"], [/\boceania\b|\banz\b/i, "oceania"]];

/** Parse one raw location string ("San Francisco, CA", "Remote - US", "London, England, United Kingdom"). */
export function parseLocation(raw: string): JobLocation {
  const r = raw.replace(/\s+/g, " ").trim();
  // How real boards write places: "US-CA-Menlo Park", "GB-London", "San Francisco HQ", "New York City Office", "Within Canada".
  const clean = r.replace(/^([A-Z]{2})-([A-Z]{2})-(?=\S)/, "$1, $2, ").replace(/^([A-Z]{2})-(?=[A-Z][a-z])/, "$1, ")
    .replace(/\bin[- ]office\b/gi, " ").replace(/\b(head office|headquarters|hq|offices?)\b/gi, " ").replace(/^\s*(with)?in (the )?(?=[A-Z])/i, "").replace(/\s+/g, " ").trim();
  const out: JobLocation = { raw: r, city: null, region: null, country: null };
  if (!r) return out;
  if (COUNT_RE.test(r)) return { ...out, is_count: true };
  if (REMOTE_RE.test(r)) out.remote = true;
  const parts = clean.replace(/\((.*?)\)/g, ", $1").split(/\s*(?:,|\/| - | – |·)\s*/).map((p) => p.replace(REMOTE_RE, "").replace(/^\s*(with)?in (the )?(?=[A-Z])/i, "").replace(/^[\s-–:]+|[\s-–:]+$/g, "").trim()).filter(Boolean);
  // 1. An explicit country: a name or alias anywhere, or a bare code when it is the only or the first part ("US, CA, San Jose").
  let explicit = false;
  for (let i = parts.length - 1; i >= 0 && !out.country; i--) {
    const p = parts[i]!; const k = key(p);
    const c = countryByName.get(k) ?? (/^[A-Z]{2}$/.test(p) && (parts.length === 1 || i === 0) && COUNTRIES.has(k) ? k : undefined);
    if (c) { out.country = c; explicit = true; parts.splice(i, 1); }
  }
  // 2. A known city, consistent with the country when there is one.
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const hit = (cityByName.get(key(p)) ?? []).map((t) => CITIES.get(t)!).find((c) => !out.country || c.country === out.country);
    if (!hit) continue;
    const own = regionByCountry.get(hit.country);
    const usState = !explicit && hit.country !== "us" && !parts.some((q, j) => j !== i && own?.has(`#${q.toLowerCase()}`))
      && parts.some((q, j) => j !== i && /^[A-Z]{2}$/.test(q) && regionByCountry.get("us")!.has(`#${q.toLowerCase()}`));
    if (usState) { out.country = "us"; break; } // "Dublin, CA" is in California, not Ireland
    out.city = hit.name; out.country ??= hit.country; out.region = hit.region; parts.splice(i, 1);
    break;
  }
  // 3. A state/province name or code within the country (US, CA, AU, IN, GB tried in turn otherwise).
  const scan = (country: string) => {
    const m = regionByCountry.get(country); if (!m) return false;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]!; const k = key(p);
      const t = m.get(k) ?? (/^[A-Z]{2,3}$/.test(p) ? m.get(`#${k}`) : undefined);
      if (t) { out.region = t; parts.splice(i, 1); return true; }
    }
    return false;
  };
  if (out.country) scan(out.country);
  else for (const c of ["us", "ca", "au", "in", "gb"]) if (scan(c)) { out.country = REGIONS.get(out.region!)!.country; break; }
  // 4. A leftover bare country code.
  if (!out.country) for (let i = parts.length - 1; i >= 0; i--) { const k = key(parts[i]!); if (/^[A-Z]{2}$/.test(parts[i]!) && COUNTRIES.has(k)) { out.country = k; parts.splice(i, 1); break; } }
  // 5. Otherwise the first remaining part is a free-text city.
  if (!out.city && parts.length && !/^(hq|headquarters|office|offices|onsite|on-site|hybrid|in office|flexible|global|worldwide|international|nationwide)$/i.test(parts[0]!)) {
    const p = parts[0]!;
    if (p.length <= 40 && /[a-z]/i.test(p) && !countryByName.has(key(p)) && !AREA_WORDS.some(([re]) => re.test(p))) out.city = p;
  }
  if (out.region && !out.country) out.country = REGIONS.get(out.region)?.country ?? null;
  return out;
}

/** One raw string can list several places ("San Francisco, CA • New York, NY • United States"). */
export function splitLocations(raw: string): string[] {
  return raw.split(/\s*(?:•|;|\|| or )\s*/).map((x) => x.trim()).filter(Boolean);
}

/** Every token a list of job locations carries. */
export function locationTokens(locs: JobLocation[]): string[] {
  const t = new Set<string>();
  for (const l of locs) {
    if (l.country) { t.add(l.country); for (const a of COUNTRIES.get(l.country)?.areas ?? []) t.add(a); }
    if (l.region) t.add(l.region);
    if (l.city) t.add(`${slug(l.city)}-${l.country ?? "xx"}`);
    for (const [re, a] of AREA_WORDS) if (re.test(l.raw)) t.add(a);
  }
  return [...t];
}

/** Map anything a user typed or an old settings value ("Berlin", "usa", "CA") onto canonical tokens. */
export function normalizeLocationToken(input: string): string[] {
  const s = input.trim().toLowerCase();
  if (!s) return [];
  if (COUNTRIES.has(s) || REGIONS.has(s) || CITIES.has(s) || AREAS[s]) return [s];
  if (/^[a-z0-9-]+-[a-z]{2}$/.test(s) && !s.includes(" ")) return [s]; // free-text city token from the index
  const k = key(s);
  const city = cityByName.get(k); if (city?.length) return [city[0]!];
  const c = countryByName.get(k); if (c) return [c];
  for (const [country, m] of regionByCountry) { const t = m.get(k); if (t && country === "us") return [t]; }
  for (const m of regionByCountry.values()) { const t = m.get(k); if (t) return [t]; }
  const area = Object.entries(AREAS).find(([, v]) => key(v) === k); if (area) return [area[0]];
  const parsed = parseLocation(input);
  const toks = locationTokens([parsed]);
  return toks.length ? [parsed.city ? `${slug(parsed.city)}-${parsed.country ?? "xx"}` : parsed.region ?? parsed.country!] : [slug(s)];
}

/** Display label for a token. */
export function tokenLabel(t: string): { label: string; region: string | null; country: string | null; kind: "country" | "region" | "city" | "area" } {
  const c = COUNTRIES.get(t); if (c) return { label: c.name, region: null, country: c.code.toUpperCase(), kind: "country" };
  const r = REGIONS.get(t); if (r) return { label: r.name, region: r.code, country: r.country.toUpperCase(), kind: "region" };
  if (AREAS[t]) return { label: AREAS[t]!, region: null, country: null, kind: "area" };
  const city = CITIES.get(t);
  if (city) return { label: city.name, region: city.region ? REGIONS.get(city.region)?.code ?? null : null, country: city.country.toUpperCase(), kind: "city" };
  const m = t.match(/^(.*)-([a-z]{2})$/);
  const name = (m?.[1] ?? t).split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return { label: name, region: null, country: m?.[2] && m[2] !== "xx" ? m[2].toUpperCase() : null, kind: "city" };
}
export const countryName = (code: string) => COUNTRIES.get(code.toLowerCase())?.name ?? code.toUpperCase();
