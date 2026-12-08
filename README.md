# app-work-attributes

Aplikacja **Atlassian Forge** zespolu **FRG**, budowana i wydawana przez platforme CI/CD (Story FRG-5).

**Work attributes** - atrybut pracy przy logowaniu czasu, z listy opcji zdefiniowanej dla calej instancji Jira.

| Modul | Gdzie | Co |
|---|---|---|
| `jira:issueAction` | zgloszenie - More actions (...) | **Log work (with category)**: czas, data/godzina, atrybut, opis; obok natywnego Log work |
| `jira:issuePanel` | zgloszenie | **Work log categories**: worklogi z atrybutem, uzupelnienie brakujacego (np. czas zalogowany natywnie) |
| `jira:adminPage` | Ustawienia - Apps | **Work attributes**: opcje (dodaj, zmien nazwe, wylacz/wlacz) i przelacznik "wymagany" - tylko administratorzy Jira |
| `jira:globalPage` | Apps | **Worklog export**: zakres dat, projekt, atrybut -> CSV (do skopiowania) i tabela, sumy per atrybut |

- opcje w Forge storage (jedna konfiguracja na instancje); opcje sie **wylacza, nie usuwa** - stare worklogi i eksport zachowuja etykiete,
  zmiana nazwy zmienia etykiete takze w eksporcie (atrybut zapisany po stalym `id`)
- atrybut = wlasciwosc worklogu `work-attribute` (`{id, label}`), zapisywana w tym samym wywolaniu co worklog - dostepna tez przez REST
  (`/rest/api/3/issue/{key}/worklog?expand=properties`)
- wszystkie wywolania Jira w imieniu uzytkownika (`asUser`) - uprawnienia Jira (log work, edycja worklogu, ADMINISTER) obowiazuja
- worklogi zalogowane natywnie / z innych aplikacji maja w eksporcie atrybut `(none)`
- eksport: do 200 zgloszen na zapytanie; CSV z ochrona przed formulami (Excel)
- srodowiska: TEST -> Forge `development`, UAT -> `staging`, PROD -> `production`; testy logiki: `npm test`
