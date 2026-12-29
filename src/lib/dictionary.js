// Slowniki ze slownik-klientow-jira.xls (Story FRG-13): "Nazwa w Jirze i wyborze Log Work" (kolumna C); id opcji = slug nazwy.
// Wgrywane jednorazowo do konfiguracji kazdego srodowiska (applySeed w attributes.js); potem zmiany tylko na stronie administracyjnej.
export const SEED_ID = 'slowniki-2026-12';

export const KLIENT_BRANZA = [
  "7R",
  "Agora",
  "Aon",
  "Autenti",
  "Benefit Systems",
  "BeUsable",
  "Burda Media",
  "Coca-Cola HBC",
  "Crido",
  "Deloitte",
  "Digital Gateways",
  "DSICOM",
  "Egis",
  "Elitmind",
  "Enea",
  "Eurocast",
  "Expander",
  "Fundacja Notariatu Warszawskiego",
  "Herkules",
  "Izidrop",
  "Jameel Motors GAAC (Retail)",
  "Jameel Motors GEE",
  "Kontomatik",
  "Krakowski Bank Spółdzielczy",
  "Laude (Manticea)",
  "Lokum Deweloper",
  "MAS",
  "MDDP",
  "MJM Holdings",
  "Moto-Profil",
  "Nationale-Nederlanden",
  "Nowy Styl",
  "ORLEN CUK",
  "ORLEN Kolej",
  "ORLEN Oil",
  "ORLEN Paliwa",
  "ORLEN Petrobaltic",
  "ORLEN SA",
  "ORLEN Termika",
  "ORLEN Termika Silesia",
  "Paybull (TRDX)",
  "Paymentic",
  "PayPo Rumunia",
  "PayPro (Przelewy24)",
  "PFR Nieruchomości",
  "PFR Ventures",
  "PGE Energia Ciepła",
  "PKW (d. Tauron Wydobycie)",
  "Platis",
  "Polfa Tarchomin",
  "Polpharma",
  "Polskie ePłatności (PeP)",
  "Profitia",
  "PWPW",
  "Qemetica",
  "Rafineria Gdańska",
  "Respect Energy",
  "RK Operation",
  "Savills",
  "Skarbiec TFI",
  "Sodexo",
  "STS",
  "Tele-Fonika Kable",
  "Transcash.eu",
  "TUW",
  "Varmenu",
  "VIVE Management",
  "Zakłady Drobiarskie Koziegłowy",
  "Branża: Fintech, Płatności i Pożyczki",
  "Branża: Energetyka, Paliwa i Surowce",
  "Branża: Doradztwo, Audyt i Prawo",
  "Branża: Brokerzy, Franczyzy i Sieci Partnerskie",
  "Branża: Finanse, Bankowość i Rynek Kapitałowy",
  "Branża: Logistyka i Spedycja (TSL)",
  "Branża: FMCG i Produkcja Dóbr Konsumpcyjnych",
  "Branża: Farmacja i Medycyna",
  "Branża: IT, Software & Tech",
  "Branża: Nieruchomości i Budownictwo",
];

// Reguly wg srodowiska Forge: production = instancja docelowa (hobly), pozostale = instancja POC.
export const SEED_RULES = {
  PRODUCTION: { 'klient-branza': 'project in (V2, SDV, CRSN)' },
  default: { 'klient-branza': 'project in (CCD, CCD2, DEMO)' },
};

/** Strony produkcyjne z innymi projektami (FRG-21: produkcja na kilku stronach) - maja pierwszenstwo przed srodowiskiem. */
export const SEED_RULES_BY_SITE = {
  'hobly.atlassian.net': { 'klient-branza': 'project in (V2, SDV, CRSN)' },
  'vercly-support.atlassian.net': { 'klient-branza': 'project = VCS' },
};

export const siteHost = (siteUrl) => String(siteUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();

export function seedFields(environmentType, siteUrl = '') {
  const jql = SEED_RULES_BY_SITE[siteHost(siteUrl)] || SEED_RULES[environmentType] || SEED_RULES.default;
  return [
    { id: 'klient-branza', label: 'Klient/Branża', active: true, options: KLIENT_BRANZA.map((label) => ({ label, active: true })),
      rules: [{ id: 'klient-branza-r1', jql: jql['klient-branza'], state: 'required' }] },
    // pole Produkt (VC, V1, VOF) wycofane - tam, gdzie juz wgrane (development), usuwa sie je przyciskiem Delete field
  ];
}
