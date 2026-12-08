# Diagrame de arhitectură și design

Diagramele sunt scrise în Mermaid și randate direct de GitHub. Au fost generate din codul real din `src/` și din `prisma/schema.prisma`, nu din planul inițial. Fiecare diagramă are și un export PNG în [`png/`](png/), pentru prezentare sau pentru lucrarea scrisă.

## Index

| # | Fișier | Conținut | PNG |
| --- | --- | --- | --- |
| 1 | [01-componente.md](01-componente.md) | Componente: module, porturi, adaptoare, cu dependențele îndreptate spre domeniu (8 diagrame: ansamblu + câte una pe modul) | [1.1](png/01-componente-1.png) · [1.2](png/01-componente-2.png) · [1.3](png/01-componente-3.png) · [1.4](png/01-componente-4.png) · [1.5](png/01-componente-5.png) · [1.6](png/01-componente-6.png) · [1.7](png/01-componente-7.png) · [1.8](png/01-componente-8.png) |
| 2 | [02-hexagonala.md](02-hexagonala.md) | Arhitectura hexagonală, vedere de ansamblu: intrare, nucleu, ieșire | [2](png/02-hexagonala-1.png) |
| 3a | [03-clase-creationale.md](03-clase-creationale.md) | Clase: C1 Factory Method, C2 Abstract Factory (a, b), C3 Builder, C4 Prototype | [C1](png/03-clase-creationale-1.png) · [C2a](png/03-clase-creationale-2.png) · [C2b](png/03-clase-creationale-3.png) · [C3](png/03-clase-creationale-4.png) · [C4](png/03-clase-creationale-5.png) |
| 3b | [04-clase-structurale.md](04-clase-structurale.md) | Clase: S1 Adapter, S2 Facade, S3 Decorator, S4 Proxy, S5 Composite, S6 Bridge | [S1](png/04-clase-structurale-1.png) · [S2](png/04-clase-structurale-2.png) · [S3](png/04-clase-structurale-3.png) · [S4](png/04-clase-structurale-4.png) · [S5](png/04-clase-structurale-5.png) · [S6](png/04-clase-structurale-6.png) |
| 3c | [05-clase-comportamentale.md](05-clase-comportamentale.md) | Clase: B1 Strategy, B2 State, B3 Observer, B4 Command, B5 Chain of Responsibility, B6 Template Method | [B1](png/05-clase-comportamentale-1.png) · [B2](png/05-clase-comportamentale-2.png) · [B3](png/05-clase-comportamentale-3.png) · [B4](png/05-clase-comportamentale-4.png) · [B5](png/05-clase-comportamentale-5.png) · [B6](png/05-clase-comportamentale-6.png) |
| 4 | [06-secventa-checkout.md](06-secventa-checkout.md) | Secvență: `POST /checkout` complet, de la client la notificări, cu ramurile de eșec | [4](png/06-secventa-checkout-1.png) |
| 5 | [07-activitati-procesare-comanda.md](07-activitati-procesare-comanda.md) | Activități: 5.1 checkout (validare, stoc), 5.2 după plasare (plată refuzată, expediere, anulare, rambursare) | [5.1](png/07-activitati-procesare-comanda-1.png) · [5.2](png/07-activitati-procesare-comanda-2.png) |
| 6 | [08-stari-comanda.md](08-stari-comanda.md) | Stări: ciclul de viață al comenzii, cu tranzițiile din `domain/state/` | [6](png/08-stari-comanda-1.png) |
| 7 | [09-er-baza-de-date.md](09-er-baza-de-date.md) | ER: schema PostgreSQL (7.1 utilizatori, catalog, coș; 7.2 comenzi, plăți, livrări, notificări, audit) | [7.1](png/09-er-baza-de-date-1.png) · [7.2](png/09-er-baza-de-date-2.png) |

## Cele 16 patternuri

Fiecare pattern are o diagramă de clase proprie, cu clasele reale și fișierul sursă în titlu. C2 (Abstract Factory) are două diagrame, ca să rămână lizibile: structura abstractă și familiile concrete. În total sunt 17 diagrame pentru 16 patternuri. Singleton nu este numărat ca pattern.

| Cod | Pattern | Modul | Fișier |
| --- | --- | --- | --- |
| C1 | Factory Method | `notifications` | [03-clase-creationale.md](03-clase-creationale.md) |
| C2 | Abstract Factory | `payments` | [03-clase-creationale.md](03-clase-creationale.md) |
| C3 | Builder | `ordering` | [03-clase-creationale.md](03-clase-creationale.md) |
| C4 | Prototype | `ordering`, `cart` | [03-clase-creationale.md](03-clase-creationale.md) |
| S1 | Adapter | `payments`, `shipping` | [04-clase-structurale.md](04-clase-structurale.md) |
| S2 | Facade | `ordering` | [04-clase-structurale.md](04-clase-structurale.md) |
| S3 | Decorator | `ordering` | [04-clase-structurale.md](04-clase-structurale.md) |
| S4 | Proxy | `catalog` | [04-clase-structurale.md](04-clase-structurale.md) |
| S5 | Composite | `catalog` | [04-clase-structurale.md](04-clase-structurale.md) |
| S6 | Bridge | `notifications` | [04-clase-structurale.md](04-clase-structurale.md) |
| B1 | Strategy | `shipping` | [05-clase-comportamentale.md](05-clase-comportamentale.md) |
| B2 | State | `ordering` | [05-clase-comportamentale.md](05-clase-comportamentale.md) |
| B3 | Observer | `shared`, `ordering`, `payments`, `notifications` | [05-clase-comportamentale.md](05-clase-comportamentale.md) |
| B4 | Command | `admin` | [05-clase-comportamentale.md](05-clase-comportamentale.md) |
| B5 | Chain of Responsibility | `ordering` | [05-clase-comportamentale.md](05-clase-comportamentale.md) |
| B6 | Template Method | `payments` | [05-clase-comportamentale.md](05-clase-comportamentale.md) |

## Convenții

- În diagramele de componente, săgeata continuă înseamnă „depinde de”, iar cea punctată înseamnă „implementează”. Toate săgețile arată spre porturi și spre nucleu, conform regulii `adapters → application → domain` verificate de `tests/unit/architecture.test.ts`.
- Legăturile dintre module trec doar prin adaptoare anti-corupție din `adapters/<alt-modul>/`.
- În diagrama hexagonală, săgețile arată direcția apelului, nu a dependenței de cod. Dependențele de cod către nucleu sunt explicate în textul fișierului.
- În diagrama ER, linia punctată marchează o referință logică fără cheie străină în baza de date.

## Regenerarea PNG-urilor

PNG-urile au fost exportate cu [`@mermaid-js/mermaid-cli`](https://github.com/mermaid-js/mermaid-cli), care primește fișierul Markdown și produce un PNG pentru fiecare bloc ```` ```mermaid ````, numerotat în ordinea din fișier (`<fișier>-N.png`):

```powershell
npm install --no-save @mermaid-js/mermaid-cli
npx mmdc -i docs/diagrams/01-componente.md -o docs/diagrams/png/01-componente.png --scale 2
```

Dacă Chrome nu este descărcat de Puppeteer, se poate indica unul local printr-un fișier de configurare dat cu `-p`. Pe diagramele mari poate fi nevoie de `protocolTimeout` mai mare în acel fișier.
