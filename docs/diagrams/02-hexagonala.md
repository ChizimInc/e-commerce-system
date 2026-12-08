# 2. Arhitectura hexagonală: vedere de ansamblu

Vedere pentru prezentare: **intrarea** (cine cere ceva sistemului), **nucleul** (logica de business, fără nicio tehnologie) și **ieșirea** (de ce are nevoie nucleul din exterior). Nucleul vorbește cu exteriorul doar prin **porturi** (interfețe TypeScript); fiecare tehnologie concretă este un **adaptor** care implementează un port.

Regula dependențelor: `adapters → application → domain`. Săgețile din diagramă arată **sensul unui apel** (intrare → nucleu → ieșire); în codul sursă, dependența este invers pe partea de ieșire: adaptoarele implementează porturile `out` definite în nucleu, iar nucleul nu importă niciun adaptor.

```mermaid
---
title: "Arhitectura hexagonală · intrare → nucleu → ieșire"
---
flowchart LR
  subgraph IN["INTRARE · adaptoare primare"]
    direction TB
    rest["REST API<br/>Express routers<br/>(8 module)"]
    swagger["Swagger UI<br/>/docs"]
    hooks["Webhook-uri plăți<br/>Stripe · PayPal · COD"]
    cli["Scripturi seed și smoke<br/>(prin HTTP)"]
  end

  subgraph HEX["NUCLEU · logica de business"]
    direction LR
    pin(["Porturi IN<br/>use case-uri expuse"])
    app["Aplicație<br/>CheckoutFacade · OrderService<br/>PayOrder · ShipOrder<br/>AdminCommandInvoker"]
    dom["Domeniu<br/>Order + State · Cart<br/>Product / Bundle · Payment<br/>Shipment · Money · evenimente"]
    pout(["Porturi OUT<br/>repository-uri · PaymentGateway<br/>CourierService · NotificationChannel<br/>EventBus"])
  end

  subgraph OUT["IEȘIRE · adaptoare secundare"]
    direction TB
    db[("PostgreSQL<br/>Prisma · in-memory în teste")]
    pay["Furnizori de plată<br/>Stripe · PayPal · COD"]
    cour["Curieri<br/>FastCourier · PostOffice<br/>StorePickup"]
    notif["Canale de notificare<br/>Email · SMS · Push (outbox)"]
    bus["EventBus<br/>in-memory"]
  end

  rest --> pin
  swagger -. "documentează" .-> rest
  hooks --> pin
  cli --> rest

  pin --> app
  app --> dom
  app --> pout

  pout --> db
  pout --> pay
  pout --> cour
  pout --> notif
  pout --> bus
```

Cum se citește:

| Zonă | Ce conține | Unde în cod |
| --- | --- | --- |
| Intrare | routere Express + scheme Zod + documentul OpenAPI; scripturile `seed` și `smoke` pornesc aplicația sau o apelează prin HTTP | `modules/*/adapters/http/`, `infrastructure/http/`, `prisma/seed.ts`, `scripts/` |
| Nucleu | porturi `in`/`out`, use case-uri (`application/`), entități, value objects, stări, evenimente (`domain/`) | `modules/*/{ports,application,domain}/`, `shared/` |
| Ieșire | persistență (Prisma sau in-memory), furnizori de plată, curieri, canale de notificare, magistrala de evenimente | `modules/*/adapters/{persistence,providers,couriers,channels}/`, `shared/events/` |
| Asamblare | singurul loc care alege implementările concrete (DI manual) | `composition-root.ts` |

Același nucleu rulează cu adaptoare Prisma/PostgreSQL în producție și cu adaptoare in-memory în teste: aceeași cablare (`createApplication`), alte implementări ale porturilor `out`.
