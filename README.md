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

- **Tylko Log work (with category) (FRG-15)**: modul `jira:timeTrackingProvider` (Preview). Po wybraniu aplikacji w Ustawienia - System -
  Time tracking (cala instancja) Jira ukrywa natywny przycisk Log work i zakladke Work log, a pole Time tracking przyjmuje tylko
  pozostaly czas; zakladka **Work log** aplikacji (`jira:issueActivity`, tylko gdy aplikacja jest dostawca) pokazuje worklogi z polami
  i komentarzem. API worklogow nie jest blokowane (inne aplikacje / skrypty). Cofniecie: wybor dostawcy Jira w tych samych ustawieniach
- **Gdzie dostepny jest Log work (with category) (FRG-16)**: reguly JQL w konfiguracji (bez stanu); brak regul = wszystkie zgloszenia,
  inaczej tylko pasujace (to samo jedno wywolanie `/jql/match` co reguly pol). Poza regulami okno pokazuje komunikat, zapis odrzucany
  (sprawdzane w resolverze). Przycisk akcji jest widoczny zawsze - warunki wyswietlania modulu nie obsluguja JQL
- **Pola i opcje** w Forge storage (jedna konfiguracja na instancje); pola i opcje sie **wylacza, nie usuwa** - stare worklogi
  i eksport zachowuja etykiete; zmiana nazwy dziala tez wstecz (wartosci zapisane po stalym `id`)
- **Reguly JQL w kazdym polu**: pole jest pokazane na zgloszeniu, gdy pasuje ktorakolwiek z jego regul (JQL -> Optional / Required;
  Required wygrywa); pusty JQL = wszystkie zgloszenia; brak pasujacej reguly = pole ukryte. Dopasowanie regul wszystkich pol jednym
  wywolaniem `/rest/api/3/jql/match` (ten sam JQL raz), JQL sprawdzany przy zapisie (`/jql/parse?validation=strict`, blad z nazwa pola
  i numerem reguly). Przyklad: Firma - `project = VS AND key in (VS-2, VS-3, VS-4)` -> Required; Branza - `key = VS-1` -> Required.
  Konfiguracje v1 i v2 (reguly wspolne dla pol) migrowane automatycznie
- **Slownik (FRG-13)**: pole **Klient/Branza** (68 klientow + 10 branz, nazwy z kolumny C `slownik-klientow-jira.xls`) ->
  `src/lib/dictionary.js`; wgrywane **raz w kazdym srodowisku** przy pierwszym odczycie konfiguracji (`applySeed`, znacznik `seeds`),
  dotychczasowe pola wylaczone; potem zmiany tylko w UI. Regula (wymagane) wg srodowiska: production (hobly.atlassian.net)
  `project in (V2, SDV, CRSN)`, development/staging (POC) `project in (CCD, CCD2, DEMO)`. Pole Produkt wycofane (usuwane Delete field)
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
- **Timesheet (FRG-22)**: strona Apps > Worklogs, zakladka Timesheet (domyslna; obok Export) - wiersz osoby (suma) z wierszami projektow, kolumny = dni (weekendy
  wyszarzone, dzisiaj zaznaczone), suma wiersza i dnia; domyslnie biezacy miesiac, 1-3 miesiace (`MAX_MONTHS`), filtr osob;
  przyciski **Download timesheet / worklogs (.xlsx)** zapisuja plik w przegladarce (Frame: Blob + `<a download>`, wlasny zapis xlsx `static/grid/src/xlsx.js` bez bibliotek); dane jak eksport (`collectWorklogs`, uprawnienia uzytkownika), agregacja `src/lib/timesheet.js`; siatka w `Frame` (`static/grid`)
- **kopiowanie eksportu (FRG-19)**: przyciski **Copy for Excel** (tabulatory - Ctrl+V rozklada na komorki) i **Copy CSV**; UI Kit nie
  ma dostepu do schowka, wiec przyciski sa w `Frame` (statyczna aplikacja `static/copy`, budowana przez `npm run build` / `prepare`,
  dane przez `events` z `@forge/bridge`); zapas: `execCommand('copy')`, a gdy przegladarka zablokuje - komunikat (zaznacz CSV i Ctrl+C)
- eksport zbiorczy, bez limitu zgloszen: `/worklog/updated` (od daty "od" minus 31 dni zapasu) -> `/worklog/list` (1000 naraz)
  -> zgloszenia/epiki (`id in (...)`, 100 naraz); limit czasu wywolania Forge (~25 s) - przy przekroczeniu komunikat "krotszy zakres";
  CSV z ochrona przed formulami (Excel)
- wszystkie wywolania Jira w imieniu uzytkownika (`asUser`) - obowiazuja uprawnienia Jira
- srodowiska: TEST -> Forge `development`, UAT -> `staging` (cicd-proofofconcept), PROD -> `production` na **hobly.atlassian.net**
  (zmienna `FORGE_SITE` srodowiska GitHub `prod` tego repo); testy logiki: `npm test`
