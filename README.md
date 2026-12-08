# E-commerce System

Sistem de e-commerce cu **arhitectură hexagonală** (Ports & Adapters), construit pentru a fi ușor de extins cu furnizori noi de plată, curieri și canale de notificare. Proiect universitar TPSS + ASS.

Aplicația oferă un API REST (fără frontend, documentat în Swagger UI) cu: autentificare JWT și roluri (CUSTOMER / ADMIN), catalog cu categorii ierarhice și pachete, coș, comenzi cu ciclu de viață (`NEW → PAID → SHIPPED → DELIVERED`, plus `CANCELLED` / `REFUNDED`), plăți prin trei furnizori (Stripe, PayPal, ramburs; toți mock-uri locale), livrări prin doi curieri și ridicare din magazin, notificări pe email / SMS / push (simulate), re-comandă și operații de administrare cu istoric și undo. Sunt implementate **16 design patterns** (vezi [tabelul](#design-patterns-implementate)).

**Stack:** Node.js 22+, TypeScript (strict), Express 5, PostgreSQL 16, Prisma 7, Zod, bcrypt + JWT, Vitest, Swagger UI (OpenAPI 3).

## Cuprins

- [Cerințe](#cerințe)
- [Pornire rapidă](#pornire-rapidă)
- [Configurare (`.env`)](#configurare-env)
- [Baza de date: Docker, migrații, seed](#baza-de-date-docker-migrații-seed)
- [Rulare](#rulare)
- [Teste și calitatea codului](#teste-și-calitatea-codului)
- [Smoke test](#smoke-test)
- [Scripturile din `package.json`](#scripturile-din-packagejson)
- [Structura proiectului](#structura-proiectului)
- [Arhitectura hexagonală](#arhitectura-hexagonală)
- [Utilizarea API-ului](#utilizarea-api-ului) (autentificare, endpoint-uri, comenzi, plăți, livrări, notificări, checkout, re-comandă, comenzi admin)
- [Design patterns implementate](#design-patterns-implementate)
- [Limitări cunoscute](#limitări-cunoscute)
- [Licență](#licență)

## Cerințe

- [Node.js](https://nodejs.org/) 22 sau mai nou (și `npm`, inclus)
- [Docker](https://www.docker.com/) cu Docker Compose v2 (pentru PostgreSQL)
- `git`

## Pornire rapidă

Pașii de mai jos pornesc aplicația cu date demo de la zero (comenzi în bash; în PowerShell, `cp` se înlocuiește cu `Copy-Item`).

```bash
git clone https://github.com/ChizimInc/e-commerce-system.git
cd e-commerce-system
npm install
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
```

Editează `.env` și setează **obligatoriu** (parolele nu au valori implicite, iar secretele din `.env.example` sunt doar șabloane, refuzate în `production`):

- `JWT_SECRET` (minim 32 de caractere), `PAYMENT_WEBHOOK_SECRET` (minim 16 caractere);
- `SEED_ADMIN_PASSWORD` și `SEED_CUSTOMER_PASSWORD` (minim 8 caractere), parolele contului de administrator și ale clientului demo.

Un secret aleatoriu se generează cu: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`.

```bash
docker compose up -d --wait   # pornește PostgreSQL și așteaptă să fie „healthy”
npm run db:generate           # clientul Prisma (cod generat, nu e în repository)
npm run db:deploy             # aplică migrațiile
npm run db:seed               # administrator, client demo, catalog și comenzi demo
npm run dev                   # http://localhost:3000
```

Apoi deschide <http://localhost:3000/docs> (Swagger UI), autentifică-te cu `POST /auth/login` (contul `admin@example.com` sau `client@example.com`, cu parola setată în `.env`), apasă **Authorize**, lipește `accessToken` și încearcă endpoint-urile. Pentru verificarea automată a întregului flux, vezi [Smoke test](#smoke-test).

## Configurare (`.env`)

Toată configurarea vine din variabile de mediu, validate cu Zod la pornire (o valoare invalidă oprește aplicația cu un mesaj clar). `.env.example` conține toate variabilele, cu valori potrivite pentru dezvoltare locală.

| Variabilă                                                               | Implicit                 | Rol                                                                                                                                                    |
| ----------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                                                  | `3000`                   | portul HTTP                                                                                                                                            |
| `NODE_ENV`                                                              | `development`            | `development` / `test` / `production` (în `production` valorile-șablon din `.env.example` sunt refuzate)                                               |
| `LOG_LEVEL`                                                             | `info`                   | `debug` / `info` / `warn` / `error`                                                                                                                    |
| `DATABASE_URL`                                                          | (obligatoriu)            | URL PostgreSQL; valoarea din `.env.example` se potrivește cu `docker-compose.yml`                                                                      |
| `JWT_SECRET`                                                            | (obligatoriu)            | secretul de semnare JWT, minim 32 de caractere                                                                                                         |
| `JWT_EXPIRES_IN_SECONDS`                                                | `3600`                   | valabilitatea tokenului (60..86400)                                                                                                                    |
| `BCRYPT_ROUNDS`                                                         | `10`                     | costul bcrypt (4..15)                                                                                                                                  |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_SECONDS`                | `30` / `900`             | limita de cereri per IP pe `/auth/register` și `/auth/login` (peste ea: 429)                                                                           |
| `VAT_PERCENT`                                                           | `19`                     | cota TVA (0 = fără TVA)                                                                                                                                |
| `DISCOUNT_TIERS`                                                        | `50000:5,100000:10`      | praguri `cenți:procent` (de la 500.00 → 5%, de la 1000.00 → 10%); gol = fără reduceri; pragurile trebuie să fie distincte, cu procent strict crescător |
| `SHIPPING_COUNTRIES`                                                    | `RO,MD`                  | țările de livrare (coduri ISO)                                                                                                                         |
| `MAX_ORDER_AMOUNT_CENTS`                                                | `100000000`              | totalul maxim al unei comenzi (cenți, cel mult 2147483647)                                                                                             |
| `FRAUD_MAX_ORDERS_PER_WINDOW` / `FRAUD_WINDOW_SECONDS`                  | `5` / `600`              | câte comenzi are voie un client într-o fereastră de timp                                                                                               |
| `FRAUD_SUSPICIOUS_AMOUNT_CENTS`                                         | `50000000`               | peste acest total, comanda cere verificare manuală (e refuzată automat)                                                                                |
| `PAYMENT_WEBHOOK_SECRET`                                                | (obligatoriu)            | secretul HMAC al webhook-urilor furnizorilor de plată, minim 16 caractere                                                                              |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`                              | `admin@example.com` / –  | contul ADMIN creat de `npm run db:seed` (parola e obligatorie pentru seed, minim 8 caractere)                                                          |
| `SEED_CUSTOMER_EMAIL` / `SEED_CUSTOMER_PASSWORD`                        | `client@example.com` / – | clientul demo creat de seed (parola e obligatorie pentru seed)                                                                                         |
| `SMOKE_BASE_URL`                                                        | `http://localhost:$PORT` | adresa aplicației pornite, pentru `npm run smoke`                                                                                                      |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | `ecommerce` ×3 / `5432`  | opționale, citite doar de `docker-compose.yml`; dacă le schimbi, actualizează și `DATABASE_URL`                                                        |

Variabilele `SEED_*` și `SMOKE_BASE_URL` nu sunt citite de aplicație, ci doar de scripturile `db:seed` și `smoke`. `.env` e în `.gitignore`: nu se urcă niciodată pe GitHub.

## Baza de date: Docker, migrații, seed

```bash
docker compose up -d --wait   # PostgreSQL 16, volum persistent, port doar pe 127.0.0.1
docker compose ps             # statusul trebuie să fie „healthy”
npm run db:generate           # generează clientul Prisma în src/generated (necesar după clone și după orice schimbare de schemă)
npm run db:deploy             # aplică migrațiile existente (prisma migrate deploy), pentru rulare și CI
npm run db:migrate            # dezvoltare: creează și aplică migrații noi după modificarea schemei (prisma migrate dev)
npm run db:seed               # date demo (vezi mai jos)
```

**Reset complet** (șterge toate datele): `docker compose down -v`, apoi din nou `docker compose up -d --wait`, `npm run db:deploy`, `npm run db:seed`.

### Seed (`npm run db:seed`)

Seed-ul este **idempotent** (poate fi rulat de mai multe ori; ce există deja nu se recreează) și nu are parole implicite: `SEED_ADMIN_PASSWORD` și `SEED_CUSTOMER_PASSWORD` sunt obligatorii. Creează:

- un administrator (`SEED_ADMIN_EMAIL`, rol ADMIN) și un client demo (`SEED_CUSTOMER_EMAIL`, rol CUSTOMER);
- 5 categorii (una cu subcategorie: `Electronice` → `Periferice`), 14 produse cu stoc și 2 pachete (`Set birou`, `Pachet fitness`);
- 6 comenzi ale clientului demo, în stările `NEW`, `PAID`, `SHIPPED`, `DELIVERED`, `CANCELLED` și `REFUNDED`, plătite prin cei trei furnizori (card, PayPal, ramburs), cu notificări în istoric și o comandă de administrare (reaprovizionare) în istoricul auditabil.

Datele demo **nu se inserează direct în baza de date**: seed-ul pornește aplicația reală în același proces și o apelează prin HTTP (înregistrare, `POST /products`, `POST /checkout`, `POST /orders/:id/shipment`, anulare cu rambursare etc.), deci trec prin aceleași use case-uri, validări și evenimente ca în utilizarea normală. Singura scriere directă este contul ADMIN, fiindcă rolul ADMIN nu se poate cere prin API-ul public. **Nu rula seed-ul pe o bază de date reală:** adaugă un administrator și date demo oricărui `DATABASE_URL` setat. Idempotența se bazează pe nume (un produs demo dezactivat între timp nu apare în catalog, deci o nouă rulare l-ar recrea) și pe faptul că aplicația nu rulează în același timp cu seed-ul (cache-ul ei de produse, TTL 60 s, ar fi învechit). `prisma migrate reset` rulează tot acest seed (`prisma.config.ts`) și cere variabilele `SEED_*`. Comenzile demo se generează o singură dată, cât timp clientul demo nu are nicio comandă. Dacă o rulare se oprește în mijlocul lor, a doua nu le completează (clientul are deja comenzi): folosește [resetul complet](#baza-de-date-docker-migrații-seed). Pentru ca cele 6 comenzi să treacă într-un minut, seed-ul ridică limita anti-frauda de comenzi pe fereastră (doar pentru procesul lui; aplicația pornită după aceea folosește valorile din `.env`).

## Rulare

```bash
npm run dev                   # dezvoltare, cu reload automat (tsx watch)
npm run build && npm start    # producție: compilează în dist/ și pornește dist/main.js
```

- Health check: <http://localhost:3000/health> (verifică și conexiunea la baza de date)
- Documentație API (Swagger UI): <http://localhost:3000/docs>

**Swagger UI.** Operațiile sunt grupate pe module (System, Auth, Catalog, Catalog (admin), Cart, Orders, Checkout, Payments, Shipping, Notifications, Admin). Fiecare are descriere, schema cererii și a răspunsurilor, codurile de eroare posibile (toate cu forma `{ "error": { "code", "message" } }`) și, dacă cere autentificare, lacăt (Bearer). Ca să încerci o rută protejată: execută `POST /auth/login`, copiază `accessToken`, apasă **Authorize**, lipește-l (fără prefixul `Bearer`) și execută rutele cu **Try it out**. Rutele cu `/admin`, cele de „Catalog (admin)”, `POST /orders/{id}/shipment` și `PATCH /orders/{id}/status` cer un token de ADMIN.

## Teste și calitatea codului

```bash
npm test                  # suita completă (Vitest): unitare + integrare + contracte repository-uri
npm run test:coverage     # aceeași suită, cu raport de acoperire (v8)
npm run test:watch        # rulare continuă în dezvoltare
npm run lint              # ESLint (typescript-eslint, reguli cu tipuri)
npm run typecheck         # verificare TypeScript fără emitere
npm run format:check      # Prettier (verificare); `npm run format` reformatează
```

Există două moduri de rulare ale suitei, în funcție de `DATABASE_URL` (citit din `.env` sau din mediu):

- **Suita completă pe PostgreSQL** (recomandat înainte de orice commit): pornește baza de date și migrațiile, apoi rulează testele cu `DATABASE_URL` setat (cel din `.env.example` se potrivește cu Docker Compose):

  ```bash
  docker compose up -d --wait
  npm run db:deploy
  npm test                    # peste 2000 de teste trecute; ~10 sărite = constrângeri PostgreSQL, fără sens pe in-memory
  ```

  Testele de contract ale repository-urilor rulează atunci pe adaptoarele in-memory **și** pe PostgreSQL. Fiecare test își creează date proprii (id-uri unice) și le șterge; rularea nu strică datele din seed.

- **Fără bază de date** (rapid, fără Docker): testele de integrare HTTP rulează oricum pe adaptoarele in-memory, iar părțile pe PostgreSQL se sar singure dacă `DATABASE_URL` e gol sau lipsește (în bash: `DATABASE_URL= npm test`; în PowerShell variabila goală nu ajunge, fiindcă testele reîncarcă `.env`, deci scoate temporar `DATABASE_URL` din `.env`). Rezultatul acoperă mai puțin: sunt sărite și testele de contract pe PostgreSQL.

Alte garanții automate: `tests/unit/architecture.test.ts` impune regula dependențelor (domain/application/ports nu importă Express, Prisma sau alte module), iar `tests/integration/openapi.coverage.test.ts` verifică structural că **fiecare rută Express este documentată** în OpenAPI (descriere, schema răspunsurilor, răspunsuri de eroare cu schema `Error`) și că securitatea Bearer / 401 / 403 din document coincide cu comportamentul real al aplicației; exemplele de cerere din document sunt validate cu aceleași scheme ca API-ul. Dacă fiecare cod de eroare documentat poate fi întors efectiv rămâne o verificare de review, nu una automată.

Fiecare pattern are cel puțin un test unitar (vezi [tabelul de patterns](#design-patterns-implementate)).

### CI

`.github/workflows/ci.yml` rulează pe fiecare push (`main`, `dev`) și pull request: instalare (`npm ci`), build, lint, format, typecheck, migrații și suita completă pe un serviciu PostgreSQL, apoi seed și smoke test pe aplicația construită. Secretele se generează la fiecare rulare, nu există valori în repository.

## Smoke test

`npm run smoke` verifică **sistemul real**: parcurge prin HTTP, față de aplicația **pornită** pe PostgreSQL, fluxul complet și afișează `PASS` / `FAIL` pe fiecare pas. Ieșire: `0` dacă toți pașii trec, `1` la primul eșec (pașii rămași apar ca `SKIP`), `2` dacă lipsește configurarea.

```bash
npm run dev                   # (sau npm run build && npm start) într-un terminal
npm run smoke                 # în altul; folosește http://localhost:$PORT sau SMOKE_BASE_URL
```

Cere doar contul ADMIN din `.env` (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, adică după `npm run db:seed`). Restul datelor le creează singur, cu nume unice: un client nou (parolă aleatorie), o categorie și un produs cu stoc 10, pe care le șterge la sfârșit. Rămân în baza de date: clientul de test și notificările lui, comenzile (API-ul nu are ștergere de comenzi), cu referințe la produsul șters, și înregistrările din istoricul comenzilor de administrare. **Rulează-l doar pe o instanță de test sau de dezvoltare**: se autentifică cu contul ADMIN din `.env` pe orice adresă pusă în `SMOKE_BASE_URL` (pe `http://` parola circulă necriptat) și creează date vizibile public pentru câteva secunde. Pașii (22):

1. health (aplicația + PostgreSQL) și Swagger UI la `/docs`;
2. client: înregistrare, login (JWT), profil; securitate (fără token 401, CUSTOMER pe rută ADMIN 403);
3. admin: login, creare categorie și produs; catalog: căutare, detalii, arbore de categorii;
4. coș (adăugare, modificare, total) și cotație de livrare;
5. `POST /checkout` cu cardul: comandă `PAID`, stoc scăzut, plată `CAPTURED`, a doua plată refuzată (409);
6. admin: expediere (`SHIPPED`, a doua expediere 409), `PATCH` care nu poate falsifica `PAID` (422), apoi `DELIVERED`;
7. notificări: cele 4 ale comenzii (plasată, plătită, expediată, livrată);
8. a doua comandă anulată de admin: rambursare (`REFUNDED`), stoc repus, 4 notificări;
9. re-comandă din comanda anulată, apoi checkout; istoricul clientului (3 comenzi);
10. comandă admin `CHANGE_PRODUCT_PRICE`, apoi `undo` (prețul revine, a doua anulare 409), verificare în istoric; curățenie.

Testul presupune configurația implicită a aplicației: țara `RO` în `SHIPPING_COUNTRIES`, cel puțin 3 comenzi permise pe fereastra anti-fraudă și un `VAT_PERCENT` / `DISCOUNT_TIERS` care nu fac ca un total să cadă exact pe sumele speciale ale mock-urilor (666.01 - 666.04). Fiecare rulare consumă 3 cereri din limita de pe `/auth` (30 / 15 minute per IP, implicit), deci aproximativ 10 rulări la rând; dacă o atingi (429), așteaptă sau mărește `AUTH_RATE_LIMIT_MAX`.

## Scripturile din `package.json`

| Script                  | Ce face                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| `npm run dev`           | pornește aplicația cu reload automat (`tsx watch src/main.ts`)   |
| `npm run build`         | `prisma generate` + compilare TypeScript în `dist/`              |
| `npm start`             | rulează aplicația compilată (`node dist/main.js`)                |
| `npm test`              | `prisma generate` + suita completă Vitest                        |
| `npm run test:watch`    | Vitest în mod continuu                                           |
| `npm run test:coverage` | suita cu raport de acoperire                                     |
| `npm run lint`          | ESLint                                                           |
| `npm run typecheck`     | `tsc --noEmit`                                                   |
| `npm run format`        | Prettier, rescrie fișierele                                      |
| `npm run format:check`  | Prettier, doar verifică                                          |
| `npm run db:generate`   | generează clientul Prisma în `src/generated`                     |
| `npm run db:migrate`    | `prisma migrate dev`: creează și aplică migrații (dezvoltare)    |
| `npm run db:deploy`     | `prisma migrate deploy`: aplică migrațiile existente             |
| `npm run db:seed`       | administrator, client demo, catalog și comenzi demo (idempotent) |
| `npm run smoke`         | smoke test pe aplicația pornită (vezi [Smoke test](#smoke-test)) |

## Structura proiectului

```
.
├── .github/workflows/ci.yml   # CI: build, lint, teste pe PostgreSQL, seed, smoke
├── docker-compose.yml         # PostgreSQL 16 pentru dezvoltare
├── .env.example               # toate variabilele de mediu, documentate
├── prisma/
│   ├── schema.prisma          # modelul de date (bani în cenți, integer)
│   ├── migrations/            # câte o migrație per etapă (init, catalog, cart, ordering, payments, ...)
│   └── seed.ts                # administrator + date demo, prin aplicația reală
├── scripts/
│   ├── smoke.ts               # smoke test pe sistemul pornit
│   └── lib/api-client.ts      # client HTTP minimal, folosit de seed și smoke
├── src/
│   ├── shared/                # Money, erori de domeniu, Principal/Role, EventBus, Logger (fără dependențe externe)
│   ├── modules/               # identity, catalog, cart, ordering, payments, shipping, notifications, admin
│   │   └── <modul>/{domain,application,ports,adapters}
│   ├── infrastructure/        # adaptoare transversale: http/ (app Express, autentificare, OpenAPI), persistence/ (client Prisma)
│   ├── composition-root.ts    # asamblarea dependențelor (DI manual): singurul loc care alege implementările concrete
│   ├── config.ts              # variabile de mediu validate cu Zod
│   └── main.ts                # punct de intrare
└── tests/
    ├── unit/                  # pe module + testul de arhitectură
    ├── integration/           # HTTP (in-memory), contracte repository-uri (in-memory și PostgreSQL), acoperirea OpenAPI
    └── helpers/               # aplicația de test, fixture-uri
```

| Modul           | Responsabilitate                                                            |
| --------------- | --------------------------------------------------------------------------- |
| `identity`      | utilizatori, înregistrare și login (bcrypt, JWT), roluri                    |
| `catalog`       | produse, categorii ierarhice, pachete, stoc; citire publică și administrare |
| `cart`          | coșul de cumpărături, total calculat, validare de stoc                      |
| `ordering`      | comenzi, ciclul de viață, preț, validare, checkout, re-comandă              |
| `payments`      | plata și rambursarea prin furnizori, webhook-uri                            |
| `shipping`      | cost de livrare, expediere prin curieri, urmărire                           |
| `notifications` | notificări la schimbarea statusului, pe canalele alese de client            |
| `admin`         | operații de administrare ca obiecte-comandă, cu istoric auditabil și undo   |

## Arhitectura hexagonală

Un sistem de e-commerce depinde de servicii externe care se schimbă des (procesatori de plăți, curieri, furnizori de email sau SMS) și trebuie să rămână testabil. Arhitectura hexagonală (Ports & Adapters) pune **logica de business în centru** (`domain` și `application`) și o izolează de exterior prin **porturi** (interfețe TypeScript); fiecare tehnologie concretă (Express, Prisma/PostgreSQL, mock-urile Stripe/PayPal, curierii, canalele de notificare) este un **adaptor** care implementează un port. Regula dependențelor este `adapters → application → domain`: domeniul nu importă Express, Prisma sau SDK-uri, iar un test automat o impune.

De ce această alegere: (1) **extensibilitate**: un furnizor de plată, un curier sau un canal nou înseamnă o fabrică și un adaptor nou, fără modificarea domeniului; (2) **testabilitate**: același cod rulează cu adaptoare in-memory în teste (suita rapidă, fără bază de date) și cu Prisma/PostgreSQL în producție, iar aceleași teste de contract validează ambele; (3) **mentenabilitate**: modulele au responsabilități clare și comunică între ele doar prin porturi și anti-corruption layers; (4) **puncte de intrare multiple**: REST azi, CLI (seed, smoke) sau altceva mâine, peste aceleași use case-uri. Alternativele respinse: arhitectura pe straturi (straturile de jos ajung să dicteze domeniul) și microservicii (cost operațional disproporționat); monolitul modular poate fi spart ulterior în servicii pe aceleași granițe. Asamblarea dependențelor se face manual, într-un singur loc, în [composition-root.ts](src/composition-root.ts).

## Utilizarea API-ului

Referința completă (scheme, exemple, toate codurile de eroare) este în Swagger UI la `/docs`; mai jos sunt regulile de comportament pe module.

### Autentificare (JWT) și roluri

1. `POST /auth/register` creează un cont **CUSTOMER** (rolul nu se poate alege; conturile **ADMIN** se creează doar prin `npm run db:seed`).
2. `POST /auth/login` întoarce `accessToken`; în Swagger UI îl pui în butonul **Authorize**, iar cu curl în antetul `Authorization: Bearer <token>`.
3. Operațiile de administrare ale catalogului cer rolul ADMIN: fără token răspund **401**, cu un CUSTOMER **403**.
4. `/auth/register` și `/auth/login` au o limită de cereri per IP (`AUTH_RATE_LIMIT_MAX` într-o fereastră de `AUTH_RATE_LIMIT_WINDOW_SECONDS`), peste care răspund **429**. În spatele unui reverse proxy, aplicația ar trebui să aibă `trust proxy` activat în Express (nu este configurabil acum, cere o modificare de cod), altfel toți clienții apar cu IP-ul proxy-ului.

### Endpoint-uri

| Zonă             | Rută                                                                                                                            | Acces                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Sistem           | `GET /health`, `GET /docs` (Swagger UI)                                                                                         | public                                                                  |
| Auth             | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`                                                                       | public / public / autentificat                                          |
| Catalog (citire) | `GET /products?q=&categoryId=&limit=&offset=`, `GET /products/:id`, `GET /categories`, `GET /bundles`, `GET /bundles/:id`       | public                                                                  |
| Catalog (admin)  | `POST/PATCH/DELETE /products`, `/categories`, `/bundles`                                                                        | ADMIN                                                                   |
| Coș              | `GET /cart`, `POST /cart/items`, `PATCH /cart/items/:itemId`, `DELETE /cart/items/:itemId`, `DELETE /cart`                      | autentificat                                                            |
| Comenzi          | `POST /orders`, `GET /orders?limit=&offset=`, `GET /orders/:id`                                                                 | autentificat (doar ale lui)                                             |
| Comenzi (admin)  | `PATCH /orders/:id/status` (doar `DELIVERED` și `CANCELLED`, vezi [Comenzi](#comenzi-și-ciclul-de-viață))                       | ADMIN                                                                   |
| Checkout         | `POST /checkout`                                                                                                                | autentificat                                                            |
| Re-comandă       | `POST /orders/:id/reorder`                                                                                                      | autentificat (doar comenzile lui)                                       |
| Plăți            | `POST /orders/:id/payment`, `GET /orders/:id/payment`                                                                           | autentificat (plata: doar proprietarul; starea: proprietarul sau ADMIN) |
| Webhook plăți    | `POST /payments/webhooks/:provider` (`stripe`, `paypal`, `cod`)                                                                 | semnătură HMAC, fără token                                              |
| Livrări          | `GET /shipping/quote`, `GET /orders/:id/shipment`                                                                               | autentificat (starea: proprietarul sau ADMIN)                           |
| Livrări (admin)  | `POST /orders/:id/shipment`                                                                                                     | ADMIN                                                                   |
| Comenzi admin    | `POST /admin/commands`, `GET /admin/commands?limit=&offset=`, `POST /admin/commands/:id/undo`, `POST /admin/commands/undo-last` | ADMIN                                                                   |
| Notificări       | `GET /notifications?limit=&offset=`, `GET /notifications/preferences`, `PUT /notifications/preferences`                         | autentificat (doar ale lui)                                             |

Detalii, scheme și exemple: Swagger UI la `/docs`.

### Comenzi și ciclul de viață

`POST /orders` creează o comandă din coșul utilizatorului (corp: `address`, `deliveryMethod`, `paymentMethod`). Prețurile și numele se **copiază** în comandă la momentul creării; stocul se scade (pentru pachete, din componente), comanda se salvează și liniile comandate se scot din coș, **într-o singură tranzacție**. Clientul vede doar comenzile lui (comanda altcuiva răspunde **404**, ca una inexistentă); ADMIN poate vedea orice comandă.

Statusul se schimbă **numai prin fluxurile care îi produc efectul real**: `PAID` prin plată (`POST /orders/:id/payment` sau `POST /checkout`), `SHIPPED` prin expediere (`POST /orders/:id/shipment`, vezi [Livrări](#livrări)), `REFUNDED` prin anularea unei comenzi plătite (rambursarea o declanșează). Tranzițiile permise (State):

```
NEW ──► PAID ──► SHIPPED ──► DELIVERED
 │       │
 │       └──► CANCELLED ──► REFUNDED   (rambursare doar dacă a fost plătită)
 └──────────► CANCELLED
```

Orice altă tranziție răspunde **422** cu codul `INVALID_ORDER_TRANSITION`.

**`PATCH /orders/:id/status` (ADMIN) nu mai poate falsifica o stare.** Rămâne doar pentru tranzițiile fără efect financiar sau logistic propriu: `DELIVERED` (din `SHIPPED`) și `CANCELLED` (din `NEW` sau `PAID`; o comandă plătită e rambursată de abonatul evenimentului și răspunsul arată starea **finală**, `REFUNDED`). Pentru `PAID`, `SHIPPED`, `REFUNDED` și `NEW` răspunde **422** `STATUS_CHANGE_NOT_ALLOWED`, cu fluxul prin care se ajunge acolo; comanda nu se atinge. Cererea trece prin comenzile de administrare (`CHANGE_ORDER_STATUS` / `CANCEL_ORDER`), deci apare în istoricul `command_history`, și când e refuzată. Regula e și în `OrderService.changeStatus`/`setStatus`, nu doar în rută. Metoda de livrare (`STANDARD`, `EXPRESS`, `STORE_PICKUP`) alege costul livrării (intră în total) și curierul (vezi [Livrări](#livrări)); metoda de plată (`CARD`, `PAYPAL`, `CASH_ON_DELIVERY`) alege furnizorul de plată (vezi [Plăți](#plăți)).

### Preț, validare și evenimente

**Preț (Decorator).** La creare, comanda calculează `subtotal` (suma liniilor), `discount`, `shipping` (costul livrării), `vat` și `total = subtotal - discount + shipping + vat` și le păstrează toate (în cenți, cu `Money`). Prețurile din catalog sunt **fără TVA**; reducerea se aplică pe subtotal (cel mai mare prag atins), livrarea se adaugă după reducere, iar TVA se aplică pe subtotalul redus plus livrare (livrarea se taxează). Orice sumă care ar depăși limita `INTEGER` din baza de date (inclusiv costul livrării și totalul după TVA) este refuzată cu **422** `INVALID_ORDER`, nu cu 500.

**Validare înainte de plasare (Chain of Responsibility).** `StockValidator → AddressValidator → AmountLimitValidator → FraudCheckValidator`; prima verigă care refuză oprește comanda, fără nicio modificare de stoc, coș sau comandă:

| Verigă                 | Refuză când                                                               | Răspuns                                                |
| ---------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------ |
| `StockValidator`       | stocul disponibil nu acoperă o linie                                      | **409** `INSUFFICIENT_STOCK`                           |
| `AddressValidator`     | țara nu e în `SHIPPING_COUNTRIES`                                         | **422** `UNSUPPORTED_COUNTRY`                          |
| `AmountLimitValidator` | totalul depășește `MAX_ORDER_AMOUNT_CENTS`                                | **422** `AMOUNT_LIMIT_EXCEEDED`                        |
| `FraudCheckValidator`  | totalul depășește pragul suspect, sau prea multe comenzi într-o fereastră | **422** `ORDER_FLAGGED` / **429** `ORDER_RATE_LIMITED` |

Lanțul se asamblează în `composition-root.ts` (`chainOf(...)`): o verigă nouă se adaugă acolo, fără a modifica `OrderService`.

**Evenimente (Observer).** După ce o tranziție este salvată, `OrderService` publică pe `EventBus` (`shared/events`) `OrderPlaced`, `OrderPaid`, `OrderShipped`, `OrderDelivered`, `OrderCancelled` sau `OrderRefunded` (fiecare stare emite câte un eveniment). Evenimentele nu poartă adresa sau numele destinatarului. Abonații se înregistrează în composition root: un jurnal (`OrderEventLogger`, doar id comandă, total, număr de linii) și `RestockOnOrderCancelled`, care **repune stocul** unei comenzi anulate, inclusiv componentele pachetelor. Repunerea este idempotentă (tabela `order_stock_restorations`): aceeași anulare procesată de două ori repune stocul o singură dată. O eroare dintr-un abonat se loghează și nu oprește ceilalți abonați și nu afectează comanda. Un al treilea abonat, `RefundOnOrderCancelled` (modulul `payments`), **rambursează** plata unei comenzi platite și anulate; un al patrulea, `OrderStatusNotifier` (modulul `notifications`), **anunță clientul** (vezi [Notificări](#notificări)).

### Plăți

`POST /orders/:id/payment` plătește o comanda `NEW` prin furnizorul ales de **metoda ei de plată**: `CARD` → Stripe, `PAYPAL` → PayPal, `CASH_ON_DELIVERY` → ramburs (curier). **Toți furnizorii sunt mock-uri locale** (fără apeluri de rețea) cu API-uri deliberat diferite; adaptoarele le aduc la același port `PaymentGateway`. Doar proprietarul comenzii poate plăti (comanda altcuiva răspunde **404**, nici ADMIN nu plătește în locul clientului). Suma plătită este totalul comenzii (după reducere și TVA), păstrat în cenți.

Fluxul (Template Method): `validate → authorize → capture → record`; apoi comanda trece în `PAID` (State) și se emite `OrderPaid`. Starea platii: `GET /orders/:id/payment` (`PENDING → CAPTURED → REFUNDING → REFUNDED`, sau `DECLINED` / `FAILED`; `AUTHORIZED` e doar stare intermediară, în memorie).

| Situație                                                                                | Răspuns                                                               | Plata                                                   |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- |
| plătită                                                                                 | **201**                                                               | `CAPTURED`, comanda `PAID`                              |
| card refuzat                                                                            | **422** `PAYMENT_DECLINED`                                            | `DECLINED` (motiv, ex. `card_declined`); se poate relua |
| eroare la furnizor / timeout                                                            | **502** `PAYMENT_PROVIDER_ERROR` / **504** `PAYMENT_PROVIDER_TIMEOUT` | `FAILED`; se poate relua                                |
| sumă peste limita furnizorului (Stripe 999.999,99; PayPal 100.000,00; ramburs 5.000,00) | **422** `AMOUNT_ABOVE_PROVIDER_LIMIT`                                 | `FAILED`, furnizorul nu e apelat                        |
| comandă deja plătită / plată în curs                                                    | **409** `ORDER_ALREADY_PAID` / `PAYMENT_IN_PROGRESS`                  | neschimbată                                             |
| comandă anulată înainte de plată                                                        | **409** `ORDER_NOT_PAYABLE`                                           | -                                                       |

**Fără dublă plată, nici la cereri simultane.** Tabela `payments` are `order_id` **unic** și o cheie de idempotență unică (`pay:<orderId>`): plata se _revendică_ inserând-o; doar cererea care a inserat-o ajunge la furnizor, celelalte primesc 409. Reluarea unei plăți `DECLINED`/`FAILED` este tot o revendicare atomică (`UPDATE … WHERE status = …`). Aceleași chei de idempotență se trimit și furnizorului. Dacă anularea comenzii se întâmplă _în timpul_ plății, suma încasată se returnează imediat; dacă decontarea comenzii (`PAID`) eșuează tranzitoriu, plata rămâne `CAPTURED` (nu se rambursează) și o nouă cerere de plată duce la capăt doar decontarea, fără o a doua încasare.

**Rambursare.** `RefundOnOrderCancelled` (Observer pe `OrderCancelled`): dacă comanda fusese plătită, rambursează prin procesorul de rambursări al furnizorului și duce comanda în `REFUNDED` (se emite `OrderRefunded`). Idempotent: rambursarea se revendică (`CAPTURED → REFUNDING`, cu concurență optimistă), deci aceeași anulare procesată de două ori sau simultan rambursează o singură dată; dacă furnizorul refuză, plata revine în `CAPTURED`. PayPal nu mai ramburseaza după 180 de zile.

**Sume speciale pentru demo și teste** (se aplică totalului comenzii; mock-urile le recunosc la autorizare): `666.01` = card refuzat, `666.02` = eroare furnizor, `666.03` = timeout, `666.04` = rambursare eșuată. Pentru un total exact, porniți aplicația cu `VAT_PERCENT=0` și `DISCOUNT_TIERS=` (gol).

**Webhook-uri.** `POST /payments/webhooks/{stripe|paypal|cod}` nu cere token: mesajul e autentificat prin semnătura HMAC-SHA256 a corpului (secretul `PAYMENT_WEBHOOK_SECRET`), verificată pe octeții primiți. Fiecare furnizor își semnează altfel mesajele (Stripe: `Stripe-Signature: t=<secunde>,v1=<hex HMAC("t.corp")>`; PayPal: `paypal-transmission-id/-time/-sig`, base64 HMAC de `id|moment|corp`; ramburs: `X-Courier-Signature`, hex HMAC al corpului), iar `WebhookVerifier`-ul din familia furnizorului le verifică și le normalizează. Semnătură greșită, lipsă sau prea veche → **403** `INVALID_WEBHOOK_SIGNATURE`. Webhook-ul doar se _reconciliază_ cu plata (răspuns `{received, matched, paymentStatus}`) și nu modifică starea ei. Exemplu (ramburs, într-un terminal bash cu `openssl`):

```bash
BODY='{"eventId":"e1","kind":"CASH_COLLECTED","ticket":"COD-T00001"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$PAYMENT_WEBHOOK_SECRET" -hex | sed 's/^.* //')
curl -X POST localhost:3000/payments/webhooks/cod -H 'Content-Type: application/json' -H "X-Courier-Signature: $SIG" -d "$BODY"
```

### Livrări

**Cost (Strategy).** Costul livrării se alege la runtime după metoda de livrare a comenzii: `ShippingCostCalculator` (contextul) primește strategia metodei (`StandardShipping`, `ExpressShipping`, `StorePickup`) din `ShippingCostStrategies`. Tarifele implicite (`STANDARD_SHIPPING_RATES`, în cenți): **standard** 15.00, gratuit de la 300.00 valoare a mărfii (înainte de reducere); **express** 30.00 plus 2.00 pentru fiecare bucată după prima (nu există greutate pe produse, deci numărul de bucăți ține loc de greutate); **ridicare din magazin** 0. Costul se adaugă la comandă prin `ShippingDecorator` (după reducere, înainte de TVA) și e salvat în `orders.shipping_amount`, deci e în totalul pe care îl plătește clientul. `GET /shipping/quote` arată, înainte de checkout, costul fiecărei metode pentru coșul curent, cu aceleași strategii ca la plasarea comenzii.

**Expediere (ADMIN).** `POST /orders/:id/shipment` pentru o comandă `PAID`: revendică livrarea (unică pe comandă), o predă curierului metodei de livrare (`STANDARD` → poștă, `EXPRESS` → curier rapid, `STORE_PICKUP` → magazin), trece comanda în `SHIPPED` (State) și emite `OrderShipped`. Curierii sunt **mock-uri locale** (fără rețea) cu API-uri deliberat diferite (curier rapid: `shipments.book`, erori cu `httpStatus`; poștă: `registerParcel`, fără excepții, valoare text, greutate în grame), aduse la portul `CourierService` prin adaptoare; id-urile lor sunt unice la fiecare pornire. `GET /orders/:id/shipment` (proprietarul sau ADMIN) arată livrarea; cât timp coletul e la curier, starea se reîmprospătează din urmărirea lui (`CREATED` → `IN_TRANSIT` → `DELIVERED`; curierul rapid avansează după 1 minut / 4 ore, poșta după 1 oră / 2 zile).

| Situație                                  | Răspuns                                                                           | Livrarea / comanda                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| expediată                                 | **201**                                                                           | `CREATED`, comanda `SHIPPED`                               |
| client (nu ADMIN) / fără token            | **403** / **401**                                                                 | neschimbate                                                |
| comandă neplătită, anulată sau rambursată | **409** `ORDER_NOT_SHIPPABLE`                                                     | -                                                          |
| comandă deja expediată (a doua cerere)    | **409** `ORDER_ALREADY_SHIPPED`                                                   | neschimbate                                                |
| expediere simultană / deja în curs        | **409** `SHIPMENT_IN_PROGRESS`                                                    | doar o cerere ajunge la curier                             |
| curierul refuză adresa / eroare / timeout | **422** `SHIPMENT_REJECTED` / **502** `COURIER_ERROR` / **504** `COURIER_TIMEOUT` | `FAILED` (cu motiv); comanda rămâne `PAID`; se poate relua |

**Fără dublă expediere, nici la cereri simultane:** tabela `shipments` are `order_id` **unic**; livrarea se _revendică_ inserând-o și doar cererea care a inserat-o ajunge la curier (reluarea unei livrări `FAILED` e tot o revendicare atomică, cu `UPDATE … WHERE status = …`). Dacă trecerea comenzii în `SHIPPED` eșuează după ce curierul a preluat coletul, livrarea rămâne `CREATED`, iar o nouă cerere duce la capăt doar trecerea comenzii, fără un al doilea colet.

**Situații simulate pentru demo și teste** (la preluarea coletului, pe ambii curieri): cod poștal `00000` sau valoare declarată (totalul comenzii) `777.01` = adresă nelivrabilă (**422**); `00001` / `777.02` = eroare la curier (**502**); `00002` / `777.03` = timeout (**504**). Ridicarea din magazin nu apelează un curier extern, deci nu are situații simulate.

### Notificări

La fiecare schimbare de stare a comenzii (`OrderPlaced`, `OrderPaid`, `OrderShipped`, `OrderDelivered`, `OrderCancelled`, `OrderRefunded`), `OrderStatusNotifier` (Observer) anunță clientul pe canalele alese de el. Canalele sunt **simulate**: scriu în _outbox_ (tabela `notifications_log`, care e și istoricul clientului) și în log (doar id notificare, canal, tip, id comandă), fără să trimită nimic real și fără date de contact: destinatarul e id-ul utilizatorului, iar textul nu conține adresa sau numele (doar referința scurtă a comenzii și totalul).

- **Canale create prin Factory Method:** `NotificationChannelFactory` (creator abstract cu `createChannel()`) are câte o subclasă pentru `EMAIL`, `SMS`, `PUSH`; `NotificationChannels` o alege la runtime după tipul din preferințele clientului. Un canal nou = o fabrică nouă, fără modificarea serviciului.
- **Tip × canal prin Bridge:** abstracția `Notification` (`OrderStatusNotification`, `PromoNotification`) decide _ce_ se spune, implementorul `NotificationChannel` decide _cum_ se formatează (email: subiect + corp; SMS: fără subiect, cel mult 160 de caractere; push: titlu de cel mult 50 + text de cel mult 120). Orice pereche tip × canal funcționează fără clase în plus.
- **Preferințe:** `GET/PUT /notifications/preferences` cu `{ "channels": ["EMAIL", "PUSH"] }` (duplicatele sunt respinse cu **400**; listă goală = nicio notificare; răspunsul întoarce canalele în ordinea standard). Implicit, un client primește doar `EMAIL` (`isDefault: true` până alege). Se aplică notificărilor viitoare.
- **Istoric:** `GET /notifications?limit=&offset=`, cele mai noi primele; fiecare client vede doar notificările lui (identitatea vine din token).
- **Erorile de notificare nu afectează comanda:** abonatul nu aruncă niciodată, iar un canal care eșuează se loghează și nu oprește celelalte canale. Abonatul e înregistrat înaintea rambursării, deci o anulare cu plată produce în istoric _anulată_, apoi _banii au fost returnați_.

### Checkout (Facade)

`POST /checkout` (corp ca la `POST /orders`: `address`, `deliveryMethod`, `paymentMethod`) înlocuiește secvența manuală `POST /orders` + `POST /orders/:id/payment`. `CheckoutFacade` e o interfață unică peste subsistemul existent și **doar orchestrează**: coșul → lanțul de validare → preț (reducere, livrare, TVA) → plasare atomică (`OrderService.placeOrder`) → plata prin furnizorul ales de metoda de plată (`PayOrder`); evenimentele pornesc notificările singure (Observer). Răspunsul spune clar rezultatul fiecărui pas (`steps`):

- **201** `outcome: PAID`: comanda e creată și plătită.
- **402** `outcome: PAYMENT_FAILED`: comanda **e creată și rămâne `NEW`**, cu stocul rezervat; `failure.code` spune de ce (`PAYMENT_DECLINED`, `PAYMENT_PROVIDER_ERROR`...). Plata se poate relua prin `POST /orders/:id/payment`, iar ADMIN poate anula comanda (stocul revine).
- Orice eroare _înainte_ de plasare (stoc, adresă, limită, anti-fraudă, coș gol) are formatul obișnuit al `POST /orders` și nu lasă nimic în urmă.

### Re-comandă (Prototype)

`POST /orders/:id/reorder` (corp opțional `{ "replaceCart": true }`) creează un coș nou din liniile unei comenzi anterioare (doar ale clientului). `Order.clone()` / `Cart.clone()` fac o copie profundă (liniile se copiază, fără id, cu stare nouă), apoi liniile se **reîmprospătează cu prețul și stocul CURENTE**: raportul (`lines`) spune pentru fiecare linie `AVAILABLE`, `REDUCED` (stocul acoperă doar o parte) sau `UNAVAILABLE` (`NOT_FOUND` / `OUT_OF_STOCK`, linia nu intră în coș) și dacă prețul s-a schimbat (`priceChanged`, cu prețul vechi și cel nou). Re-comanda **nu plasează nicio comandă** și nu atinge stocul; un coș curent nenul dă **409** `CART_NOT_EMPTY`, dacă nu se cere `replaceCart`.

### Comenzi de administrare (Command)

Operațiile ADMIN sunt obiecte-comandă (`AdminCommand`: `execute()` și, unde e sigur, `undo()`) rulate de `AdminCommandInvoker`, care scrie un istoric auditabil în `command_history` (cine, ce, când, parametri, rezultat, anulată sau nu). Înregistrarea se scrie `PENDING` **înainte** de efect și se închide după (`SUCCEEDED` / `FAILED`, cu codul erorii), deci o încercare eșuată sau o cădere la mijloc rămâne vizibilă.

| Comandă                                        | Efect                                             | Anulabilă?                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `CHANGE_PRODUCT_PRICE` (`productId`, `amount`) | schimbă prețul produsului                         | **da**: `undo` readuce prețul vechi, doar dacă prețul nu s-a mai schimbat între timp                                 |
| `ADJUST_STOCK` (`productId`, `delta`)          | adună `delta` (±) la stoc, atomic, în 0..max      | **da**: `undo` aplică ajustarea **inversă** (nu „restaurează” stocul vechi, deci vânzările dintre timp se păstrează) |
| `SET_PRODUCT_ACTIVE` (`productId`, `active`)   | activează/dezactivează (ascuns din catalog)       | **da**: `undo` readuce starea veche, doar dacă nu s-a mai schimbat                                                   |
| `CANCEL_ORDER` (`orderId`)                     | anulează comanda (rambursare + stoc + notificare) | **nu**                                                                                                               |
| `CHANGE_ORDER_STATUS` (`orderId`, `status`)    | doar `DELIVERED` (altele: 422)                    | **nu**                                                                                                               |

**Decizia despre `undo`.** O comandă are `undo()` doar când efectul ei se poate desface sigur, prin operații atomice și condiționate (compare-and-set). Comenzile cu **efecte externe** sunt marcate explicit neanulabile și refuză anularea cu **409** `COMMAND_NOT_UNDOABLE` și motivul scris: banii rambursați nu se „rambursează înapoi”, stocul repus și clientul deja notificat nu se „desfac”, iar ciclul de viață al comenzii nu are tranziții înapoi. Anularea refuză cu **409** `UNDO_CONFLICT` dacă starea s-a schimbat după comandă (nu calcă peste modificarea mai nouă), iar comanda rămâne anulabilă; o a doua anulare dă `COMMAND_ALREADY_UNDONE` (două anulări simultane aplică `undo` o singură dată, prin revendicare atomică). `undo-last` sare peste comenzile neanulabile, eșuate sau deja anulate (`NOTHING_TO_UNDO` dacă nu există niciuna).

`PATCH /orders/:id/status` rulează tot ca o comandă de administrare (vezi [Comenzi](#comenzi-și-ciclul-de-viață)): apare în istoric, și când e refuzat.

## Design patterns implementate

Sunt implementate **16 patterns** (4 creaționale, 6 structurale, 6 comportamentale); fiecare clasă de pattern are un comentariu `// Pattern: <nume> (<categorie>) – <rol>` la început și cel puțin un test unitar. Singleton nu se numără ca pattern.

| #   | Categorie      | Pattern                 | Modul                                             | Unde și ce rezolvă (fișierele principale)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | -------------- | ----------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Creațional     | Factory Method          | `notifications`                                   | `NotificationChannelFactory` declară `createChannel()`, iar subclasele creează canalul (email / SMS / push) ales la runtime; codul client nu cunoaște clasa concretă. [NotificationChannelFactory.ts](src/modules/notifications/domain/NotificationChannelFactory.ts), [channelFactories.ts](src/modules/notifications/adapters/channels/channelFactories.ts), [NotificationChannels.ts](src/modules/notifications/application/NotificationChannels.ts)                                                                                                                                   |
| C2  | Creațional     | Abstract Factory        | `payments`                                        | `PaymentProviderFactory` creează familia compatibilă gateway + procesor de rambursări + verificator de webhook pentru fiecare furnizor, fără a le amesteca. [PaymentProviderFactory.ts](src/modules/payments/ports/out/PaymentProviderFactory.ts), [StripeFactory.ts](src/modules/payments/adapters/providers/stripe/StripeFactory.ts), [PayPalFactory.ts](src/modules/payments/adapters/providers/paypal/PayPalFactory.ts), [CashOnDeliveryFactory.ts](src/modules/payments/adapters/providers/cod/CashOnDeliveryFactory.ts)                                                             |
| C3  | Creațional     | Builder                 | `ordering`                                        | `OrderBuilder` construiește o comandă pas cu pas (client, articole, adresă, livrare, plată, preț) și validează la `build()`, listând tot ce lipsește. [OrderBuilder.ts](src/modules/ordering/domain/OrderBuilder.ts)                                                                                                                                                                                                                                                                                                                                                                      |
| C4  | Creațional     | Prototype               | `ordering`                                        | `Order.clone()` / `Cart.clone()` fac o copie profundă pentru re-comandă (FR11), fără ca apelantul să cunoască structura internă. [Order.ts](src/modules/ordering/domain/Order.ts), [Cart.ts](src/modules/cart/domain/Cart.ts), [ReorderOrder.ts](src/modules/ordering/application/ReorderOrder.ts)                                                                                                                                                                                                                                                                                        |
| S1  | Structural     | Adapter                 | `payments`, `shipping`                            | Adaptoare peste API-uri externe mock cu interfețe incompatibile, aduse la porturile `PaymentGateway` / `CourierService`. [StripeGateway.ts](src/modules/payments/adapters/providers/stripe/StripeGateway.ts), [PayPalGateway.ts](src/modules/payments/adapters/providers/paypal/PayPalGateway.ts), [CashOnDeliveryGateway.ts](src/modules/payments/adapters/providers/cod/CashOnDeliveryGateway.ts), [FastCourierAdapter.ts](src/modules/shipping/adapters/couriers/fast/FastCourierAdapter.ts), [PostOfficeAdapter.ts](src/modules/shipping/adapters/couriers/post/PostOfficeAdapter.ts) |
| S2  | Structural     | Facade                  | `ordering`                                        | `CheckoutFacade` este singura interfață peste coș → validare → preț → plasare → plată → evenimente (`POST /checkout`), fără logică de business proprie. [CheckoutFacade.ts](src/modules/ordering/application/CheckoutFacade.ts)                                                                                                                                                                                                                                                                                                                                                           |
| S3  | Structural     | Decorator               | `ordering`                                        | Prețul se compune din decoratori: `BasePrice` → `DiscountDecorator` → `ShippingDecorator` → `VatDecorator`, combinabili dinamic. [PriceCalculator.ts](src/modules/ordering/domain/pricing/PriceCalculator.ts), [PricingPolicy.ts](src/modules/ordering/domain/pricing/PricingPolicy.ts)                                                                                                                                                                                                                                                                                                   |
| S4  | Structural     | Proxy                   | `catalog`                                         | `CachingProductRepository` (proxy cu cache, NFR6) și `AuthorizationProxy` (proxy de protecție pentru operațiile de admin, NFR5), fără a modifica obiectele reale. [CachingProductRepository.ts](src/modules/catalog/adapters/persistence/CachingProductRepository.ts), [AuthorizationProxy.ts](src/modules/catalog/application/AuthorizationProxy.ts)                                                                                                                                                                                                                                     |
| S5  | Structural     | Composite               | `catalog`                                         | `Product` (frunză) și `Bundle` (compus, recursiv) implementează `CatalogItem` (`getPrice()`, stoc): produsele și pachetele se tratează uniform. [CatalogItem.ts](src/modules/catalog/domain/CatalogItem.ts), [Product.ts](src/modules/catalog/domain/Product.ts), [Bundle.ts](src/modules/catalog/domain/Bundle.ts)                                                                                                                                                                                                                                                                       |
| S6  | Structural     | Bridge                  | `notifications`                                   | Abstracția `Notification` (`OrderStatusNotification`, `PromoNotification`) separată de implementorul `NotificationChannel` (email / SMS / push): fără clase per combinație tip × canal. [Notification.ts](src/modules/notifications/domain/Notification.ts), [NotificationChannel.ts](src/modules/notifications/domain/NotificationChannel.ts), [channels/](src/modules/notifications/adapters/channels)                                                                                                                                                                                  |
| B1  | Comportamental | Strategy                | `shipping`                                        | `ShippingCostStrategy` (`StandardShipping`, `ExpressShipping`, `StorePickup`) alese la runtime de `ShippingCostCalculator` după metoda de livrare. [ShippingCostStrategy.ts](src/modules/shipping/domain/ShippingCostStrategy.ts)                                                                                                                                                                                                                                                                                                                                                         |
| B2  | Comportamental | State                   | `ordering`                                        | `Order` deleagă ciclul de viață obiectelor-stare (`NewState`, `PaidState`, `ShippedState`, `DeliveredState`, `CancelledState`, `RefundedState`); tranzițiile invalide sunt refuzate fără `if/switch` mari. [state/](src/modules/ordering/domain/state), [Order.ts](src/modules/ordering/domain/Order.ts)                                                                                                                                                                                                                                                                                  |
| B3  | Comportamental | Observer                | `shared`, `ordering`, `payments`, `notifications` | Magistrala `EventBus` decuplează modulele: `OrderService` publică evenimente, iar abonații repun stocul, rambursează și notifică clientul. [InMemoryEventBus.ts](src/shared/events/InMemoryEventBus.ts), [RestockOnOrderCancelled.ts](src/modules/ordering/application/RestockOnOrderCancelled.ts), [RefundOnOrderCancelled.ts](src/modules/payments/application/RefundOnOrderCancelled.ts), [OrderStatusNotifier.ts](src/modules/notifications/application/OrderStatusNotifier.ts)                                                                                                       |
| B4  | Comportamental | Command                 | `admin`                                           | Operațiile de administrare sunt obiecte-comandă (`execute()` / `undo()`), rulate de un invocator care păstrează istoricul auditabil; operațiile cu efecte externe sunt marcate neanulabile. [AdminCommand.ts](src/modules/admin/domain/AdminCommand.ts), [commands/](src/modules/admin/application/commands), [AdminCommandInvoker.ts](src/modules/admin/application/AdminCommandInvoker.ts)                                                                                                                                                                                              |
| B5  | Comportamental | Chain of Responsibility | `ordering`                                        | Validarea checkout-ului: `StockValidator → AddressValidator → AmountLimitValidator → FraudCheckValidator`; verigile se adaugă sau se reordonează în composition root. [validation/](src/modules/ordering/application/validation), [composition-root.ts](src/composition-root.ts)                                                                                                                                                                                                                                                                                                          |
| B6  | Comportamental | Template Method         | `payments`                                        | `AbstractPaymentProcessor.process()` fixează fluxul `validate → authorize → capture → record`; subclasele (`Stripe`, `PayPal`, `CashOnDelivery`) dau doar pașii specifici. [AbstractPaymentProcessor.ts](src/modules/payments/application/AbstractPaymentProcessor.ts), [processors/](src/modules/payments/application/processors)                                                                                                                                                                                                                                                        |

Patternurile arhitecturale (Ports & Adapters, Repository, Dependency Injection prin composition root, Domain Events) nu intră în numărătoare.

## Limitări cunoscute

Proiectul este o demonstrație academică: ce urmează sunt decizii și compromisuri asumate, grupate pe teme.

**Securitate și acces**

- Tokenurile JWT **nu se pot revoca** și poartă rolul în ele: o schimbare de rol are efect abia după expirare (maxim 24 h, implicit 1 h).
- Limita de cereri există doar pe `/auth/register` și `/auth/login` (în memoria procesului); endpoint-ul de webhook nu are limită. În spatele unui reverse proxy ar trebui activat `trust proxy` în Express (nu este configurabil acum, cere o modificare de cod), altfel toți clienții apar cu IP-ul proxy-ului.
- Erorile Prisma neașteptate se loghează cu mesajul lor, care poate conține argumentele interogării (inclusiv adresa de livrare): în producție logurile trebuie tratate ca date personale. Adresa și numele destinatarului se trimit curierului (ca la orice curier real) și se păstrează în comandă.

**Date, cache și concurență**

- Cache-ul de produse este **local procesului** (TTL 60 s): cu mai multe instanțe, citirile și prețul copiat în comandă pot fi învechite până la 60 s.
- Coșul folosește „ultima scriere câștigă”: modificări simultane ale coșului (inclusiv în paralel cu plasarea unei comenzi) se pot suprapune; plasarea în sine nu pierde date (un coș modificat între timp oprește comanda cu 409 `CART_CHANGED`).
- Verificările de integritate din administrarea catalogului (ciclu de categorii, nume unic pe nivel) sunt citire-apoi-scriere, fără constrângeri în baza de date; conflictele de cheie străină sau unicitate se traduc în 409. `PATCH /products` rescrie tot rândul (inclusiv stocul), deci poate suprascrie o ajustare concurentă.
- `GET /categories` și `GET /bundles` nu sunt paginate, iar ADMIN nu are liste globale de comenzi, plăți, livrări sau notificări (doar detalii după id și istoricul comenzilor de administrare, fără filtre).
- Pachetele imbricate există în domeniu (Composite recursiv), dar se salvează doar pachete formate din produse simple.
- Referințele din comandă către produs sau pachet nu au cheie străină (comanda își păstrează numele și prețul copiate). Comenzile salvate se reconstruiesc cu aceleași validări ca la creare: o limită înăsprită ulterior ar cere migrare.
- Totalul unei comenzi e limitat la 21.474.836,47 (cât încape într-un `INTEGER` PostgreSQL); peste limită comanda e refuzată cu 422.
- Pragurile de reducere, limitele de sumă și tarifele sunt în cenți, **fără monedă**; există o singură cotă TVA și o singură treaptă de reducere (cea mai mare atinsă), fără cupoane. Tarifele de livrare sunt în cod (`STANDARD_SHIPPING_RATES`), nu în configurare; produsele nu au greutate (numărul de bucăți ține loc de ea).

**Comenzi și checkout**

- Clientul nu poate anula singur o comandă (doar ADMIN). Comanda nu păstrează istoricul tranzițiilor (doar statusul curent și `paidAt`); identitatea adminului apare în `command_history`, nu în logul tranzițiilor.
- Checkout nu e atomic peste comandă și plată: dacă plata eșuează (402), comanda rămâne `NEW` cu stocul rezervat și nu expiră singură. `POST /checkout` nu are cheie de idempotență (o repetare după un timeout de rețea găsește coșul gol, nu comandă de două ori, dar clientul nu află rezultatul inițial decât citind comenzile).
- Anti-frauda este „best effort”: o comandă peste pragul suspect e refuzată (nu intră într-o coadă de verificare), iar numărătoarea comenzilor recente nu e blocată împreună cu plasarea, deci cereri simultane pot depăși limita. `AddressValidator` verifică doar țara. Ordinea erorilor: formatul adresei și limita `INTEGER` se verifică înaintea lanțului (un coș cu stoc insuficient și adresă invalidă răspunde 422, nu 409).
- Re-comanda nu rezervă nimic (prețul și stocul se verifică din nou la checkout); un produs dezactivat apare ca indisponibil.

**Evenimente și consistență (Observer)**

- Evenimentele sunt în proces, **fără outbox și fără reluare**: dacă procesul sau baza de date cad între salvarea unei tranziții și efectele ei (repunerea stocului, rambursarea, notificarea), efectul se pierde și nu există job de reconciliere. Repunerea stocului și rambursarea sunt idempotente, deci pot fi reluate manual în siguranță; erorile se loghează cu id-ul comenzii.
- Stocul se repune după catalogul de la momentul anulării (nu după deducerile salvate la plasare) și e plafonat la maximul din catalog.
- Ordinea abonaților contează: notificările trebuie înregistrate înaintea rambursării (în composition root), altfel „banii au fost returnați” ar apărea înaintea „anulată”. Notificările rulează în handlerul evenimentului, deci un canal lent întârzie răspunsul HTTP.
- Modulul `payments` aduce evenimentul `OrderCancelled` doar prin nume și formă (contract minim): o redenumire în `ordering` nu e prinsă de compilator, ci de testele de integrare.

**Plăți (mock-uri)**

- Furnizorii sunt mock-uri în memorie: fără apeluri de rețea și **fără stare între porniri**. O plată încasată înainte de o repornire nu mai poate fi rambursată (rambursarea dă 502, iar plata rămâne `CAPTURED`). Același lucru se aplică plăților create de `npm run db:seed`: după repornirea aplicației, mock-urile nu le mai cunosc.
- Fără reconciliere automată: o plată rămasă `PENDING` blochează o nouă plată cu 409 `PAYMENT_IN_PROGRESS`; una `REFUNDING` nu se reia singură; o rambursare refuzată la anulare nu e reîncercată. Un timeout e tratat ca eșec (`FAILED`), deși rezultatul la furnizor e necunoscut; o rezervare rămasă pe jumătate nu se poate anula (portul nu are `void`).
- Aceeași cheie de idempotență (`pay:<orderId>`) la fiecare reluare; un furnizor real ar putea reda un refuz din cache.
- Webhook-urile doar se reconciliază (nu schimbă starea plății), nu se deduplică pe `eventId`, folosesc un singur secret pentru toți furnizorii și nu au limită de cereri.
- La ramburs, banii se consideră încasați la plată (în realitate, la livrare); rambursarea e mereu integrală; fereastra PayPal de 180 de zile se măsoară de la crearea plății. Un singur furnizor per metodă de plată și o singură plată per comandă (fără rate sau plată parțială).

**Livrări (mock-uri)**

- Curierii sunt mock-uri în memorie, fără stare între porniri: urmărirea unui colet preluat înainte de repornire eșuează (502), iar `GET /orders/:id/shipment` întoarce ultima stare salvată (valabil și pentru coletele din seed). Ridicarea din magazin e un „curier” local.
- O livrare rămasă `PENDING` (cădere în timpul expedierii) blochează o nouă expediere 2 minute (409), apoi se reia cu aceeași cheie de idempotență. Un timeout e tratat ca eșec.
- Portul `CourierService` nu are anulare de colet: o comandă anulată după preluarea coletului îl lasă la curier. Fiecare `GET /orders/:id/shipment` cât timp coletul e în tranzit apelează curierul (fără cache). Urmărirea e doar la cerere și nu mută comanda în `DELIVERED` (rămâne la ADMIN, prin `PATCH`). O singură livrare (un colet) per comandă.
- Cotația (`GET /shipping/quote`) se bazează pe coșul curent: un coș modificat între cotație și plasare schimbă costul.

**Notificări**

- Canalele sunt simulate (scriu în `notifications_log` și în log, fără date de contact): destinatarul e id-ul utilizatorului. Un canal real cere o fabrică, un implementor și datele de contact ale clientului.
- `PromoNotification` există și e testată, dar niciun flux nu o declanșează (nu există campanii). Preferințele sunt o listă simplă de canale per utilizator (implicit `EMAIL`); textele sunt fixe, în română, fără diacritice, iar notificarea de expediere nu include numărul de urmărire.
- Mesajul de anulare a unei comenzi plătite e prudent („dacă plata a fost încasată...”), iar o rambursare eșuată nu produce notificare. Istoricul nu se poate șterge sau marca drept citit, nu are filtre, iar un eșec de canal nu se salvează în istoric.

**Comenzi de administrare (Command)**

- Doar cinci operații trec prin comenzi (preț, stoc, activare/dezactivare produs, anulare comandă, schimbare status); restul administrării catalogului nu e auditat și nu se poate anula.
- `CANCEL_ORDER` și `CHANGE_ORDER_STATUS` sunt neanulabile prin decizie (rambursare, stoc și notificări nu se „desfac”). `undo` pentru preț, stoc și activare poate fi refuzat cu `UNDO_CONFLICT` dacă starea s-a schimbat între timp.
- Dacă procesul cade între efect și închiderea înregistrării, comanda rămâne `PENDING` deși efectul s-a aplicat (fără reconciliere). Un produs dezactivat dispare din catalog pentru toți, inclusiv ADMIN (se reactivează după id, din istoric), iar `POST /products` nu poate crea direct un produs inactiv.

**Date demo și teste**

- `npm run db:seed` ridică limita anti-frauda doar în procesul lui, ca să creeze cele 6 comenzi demo; comenzile se generează o singură dată (dacă clientul demo are deja comenzi, nu se adaugă altele).
- `npm run smoke` lasă comenzile create în baza de date (API-ul nu are ștergere de comenzi) și consumă 3 cereri din limita `/auth` la fiecare rulare.

## Licență

[MIT](LICENSE)
