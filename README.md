# app-work-attributes

Aplikacja **Atlassian Forge** zespolu **FRG**, budowana i wydawana przez platforme CI/CD (Story FRG-5, v2: FRG-6).

**Work attributes** - pola wyboru przy logowaniu czasu (np. **Firma**, **Branza**), z listami opcji i regulami JQL
zdefiniowanymi dla calej instancji Jira; eksport worklogow dla kontrolingu.

| Modul | Gdzie | Co |
|---|---|---|
| `jira:issueAction` | zgloszenie - More actions (...) | **Log work (with category)**: czas, data/godzina, pola wg regul (wymagane / opcjonalne), opis; obok natywnego Log work |
| `jira:issuePanel` | zgloszenie | **Work log categories**: worklogi z wartosciami pol; uzupelnienie brakujacych (np. po natywnym Log work) |
| `jira:adminPage` | Ustawienia - Apps | **Work attributes**: biezace pola (opcje + reguly JQL kazdego pola), pole "produkt" na epiku; osobna sekcja **Add a new field** - zapis tylko administratorzy Jira |
| `jira:globalPage` | Apps | **Worklog export**: zakres dat, projekt, filtr pola/wartosci -> CSV (do skopiowania) i tabela, sumy |

- **Pola i opcje** w Forge storage (jedna konfiguracja na instancje); pola i opcje sie **wylacza, nie usuwa** - stare worklogi
  i eksport zachowuja etykiete; zmiana nazwy dziala tez wstecz (wartosci zapisane po stalym `id`)
- **Reguly JQL w kazdym polu**: pole jest pokazane na zgloszeniu, gdy pasuje ktorakolwiek z jego regul (JQL -> Optional / Required;
  Required wygrywa); pusty JQL = wszystkie zgloszenia; brak pasujacej reguly = pole ukryte. Dopasowanie regul wszystkich pol jednym
  wywolaniem `/rest/api/3/jql/match` (ten sam JQL raz), JQL sprawdzany przy zapisie (`/jql/parse?validation=strict`, blad z nazwa pola
  i numerem reguly). Przyklad: Firma - `project = VS AND key in (VS-2, VS-3, VS-4)` -> Required; Branza - `key = VS-1` -> Required.
  Konfiguracje v1 i v2 (reguly wspolne dla pol) migrowane automatycznie
- **Slowniki (FRG-13)**: pola **Klient/Branza** (68 klientow + 10 branz, nazwy z kolumny C) i **Produkt** (VC, V1, VOF)
  z `slownik-klientow-jira.xls` -> `src/lib/dictionary.js`; wgrywane **raz w kazdym srodowisku** przy pierwszym odczycie konfiguracji
  (`applySeed`, znacznik `seeds` w konfiguracji), dotychczasowe pola wylaczone; potem zmiany tylko w UI. Reguly (wymagane) wg srodowiska:
  production (hobly.atlassian.net) - Klient/Branza `project in (V2, SDV, CRSN)`, Produkt `project = SDV`; development/staging (POC) -
  `project in (CCD, CCD2, DEMO)` / `project = CCD2`
- **Usuwanie pola z historia (FRG-14)**: przycisk **Delete field...** -> okno z ostrzezeniem (nieodwracalne; wartosci znikaja ze
  wszystkich worklogow i z eksportu, takze wstecz; alternatywa = Deactivate field) i potwierdzeniem wpisaniem nazwy pola. Pole znika
  z konfiguracji od razu (`deletedFields` - nie wraca ze starego szkicu, id nie jest uzywane ponownie); wartosci usuwa w tle konsument
  kolejki `delete-field-history` (asApp, wszystkie worklogi instancji przez `/worklog/updated`, kontynuacja co ~10 min); postep w sekcji
  **Deleted fields** strony administracyjnej
- wartosci = wlasciwosc worklogu `work-attributes` (`{ <pole>: {id, label} }`), zapisywana w tym samym wywolaniu co worklog;
  worklogi z v1 (`work-attribute`) sa czytane jako pole `attribute` (konfiguracja v1 migrowana automatycznie)
- **eksport** (kolumny dla kontrolingu): `Date, Account ID, Person, Issue, Issue summary, Project, Epic, Epic summary, Product,
  <kolumna na kazde pole>, Hours, Seconds, Started, Comment`. Epik = rodzic na poziomie epika (dla podzadan - rodzic rodzica),
  produkt = pole wybrane w konfiguracji, czytane z epika
- eksport zbiorczy, bez limitu zgloszen: `/worklog/updated` (od daty "od" minus 31 dni zapasu) -> `/worklog/list` (1000 naraz)
  -> zgloszenia/epiki (`id in (...)`, 100 naraz); limit czasu wywolania Forge (~25 s) - przy przekroczeniu komunikat "krotszy zakres";
  CSV z ochrona przed formulami (Excel)
- wszystkie wywolania Jira w imieniu uzytkownika (`asUser`) - obowiazuja uprawnienia Jira
- srodowiska: TEST -> Forge `development`, UAT -> `staging` (cicd-proofofconcept), PROD -> `production` na **hobly.atlassian.net**
  (zmienna `FORGE_SITE` srodowiska GitHub `prod` tego repo); testy logiki: `npm test`
