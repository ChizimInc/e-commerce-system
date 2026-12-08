# 5. Diagrame de activități: procesarea comenzii

Procesarea unei comenzi, cu toate ramurile de eșec, împărțită în două diagrame ca să rămână lizibile:

- **5.1** de la `POST /checkout` până la comanda plasată (eșecuri: autentificare, coș, stoc, validare, anti-fraudă, concurență);
- **5.2** de la comanda `NEW` până la stările finale (plată refuzată, expediere eșuată, anulare cu repunere de stoc și rambursare).

Culori: nodurile roșii sunt ramuri de eșec, cele verzi sunt rezultate reușite. Codurile HTTP sunt cele întoarse de API.

Fișiere de referință: [OrderService.ts](../../src/modules/ordering/application/OrderService.ts), [validators.ts](../../src/modules/ordering/application/validation/validators.ts), [PrismaOrderPlacement.ts](../../src/modules/ordering/adapters/persistence/PrismaOrderPlacement.ts), [CheckoutFacade.ts](../../src/modules/ordering/application/CheckoutFacade.ts), [PayOrder.ts](../../src/modules/payments/application/PayOrder.ts), [ShipOrder.ts](../../src/modules/shipping/application/ShipOrder.ts)

## 5.1 Checkout: de la coș la comandă plasată

```mermaid
---
title: "5.1 · De la coș la comandă plasată"
---
flowchart TD
  start(("POST /checkout<br/>client")) --> auth{"JWT valid?"}
  auth -- nu --> rej
  auth -- da --> cart["Citește coșul și articolele<br/>din catalog (preț, stoc)"]
  cart --> exists{"Coș nevid și<br/>articole existente?"}
  exists -- "nu: 422 INVALID_ORDER<br/>sau 404" --> rej
  exists -- da --> build["OrderBuilder construiește comanda NEW<br/>și calculează prețul:<br/>reducere → livrare → TVA"]

  subgraph CHAIN["Lanț de validare (Chain of Responsibility)"]
    v1{"Stock<br/>Validator<br/>stoc ok?"} -- da --> v2{"Address<br/>Validator<br/>țară ok?"}
    v2 -- da --> v3{"AmountLimit<br/>Validator<br/>sub limită?"}
    v3 -- da --> v4{"FraudCheck<br/>Validator<br/>fără fraudă?"}
  end

  build --> v1
  v1 -- "nu: 409<br/>INSUFFICIENT_STOCK" --> rej
  v2 -- "nu: 422<br/>UNSUPPORTED_COUNTRY" --> rej
  v3 -- "nu: 422<br/>AMOUNT_LIMIT_EXCEEDED" --> rej
  v4 -- "nu: 429 ORDER_RATE_LIMITED<br/>sau 422 ORDER_FLAGGED" --> rej
  v4 -- da --> tx["Plasare atomică, o tranzacție:<br/>scade stocul, inserează comanda,<br/>șterge liniile din coș"]
  tx --> ok{"Stoc încă suficient și<br/>coș nemodificat?"}
  ok -- "nu: 409, rollback" --> rej
  ok -- da --> placed(["Comandă NEW plasată<br/>OrderPlaced → notificare<br/>continuă cu plata (5.2)"])
  rej["Respins: răspuns de eroare<br/>nimic modificat, nimic rezervat"]

  classDef fail fill:#fde8e8,stroke:#c0392b,color:#6b1d14
  classDef good fill:#e6f6ea,stroke:#27ae60,color:#14532d
  class rej fail
  class placed good
```

Observație: lanțul de validare rulează **înainte** de plasare, deci orice refuz lasă baza de date neatinsă. Tranzacția de la plasare reverifică stocul condiționat (`stoc >= cantitate`) și numărul liniilor șterse din coș, ca două cereri concurente să nu poată duce stocul sub zero sau consuma de două ori același coș.

## 5.2 După plasare: plată, expediere, livrare, anulare

```mermaid
---
title: "5.2 · Plată, expediere, livrare și anulare"
---
flowchart TD
  new(["Comandă NEW<br/>stoc rezervat"]) --> pay["Plată: PayOrder<br/>procesorul furnizorului ales<br/>(autorizare → captare)"]
  pay --> paid{"Plata reușită?"}
  paid -- "nu: refuz sau eroare furnizor" --> fail["402 PAYMENT_FAILED<br/>Payment DECLINED sau FAILED<br/>comanda rămâne NEW"]
  fail --> retry{"Plata se reia?"}
  retry -- "da: POST /orders/:id/payment" --> pay
  retry -- "nu: ADMIN anulează" --> cancel
  paid -- da --> PAID(["PAID<br/>OrderPaid → notificare"])
  PAID --> ship["ADMIN expediază: ShipOrder<br/>coletul se predă curierului"]
  ship --> courier{"Curierul preia coletul?"}
  courier -- "nu: Shipment FAILED" --> shipfail["Comanda rămâne PAID<br/>expedierea se poate relua"]
  shipfail --> ship
  courier -- da --> SHIPPED(["SHIPPED<br/>OrderShipped → notificare"])
  SHIPPED --> DELIVERED(["DELIVERED<br/>stare finală"])

  cancel["Anulare de către ADMIN<br/>doar din NEW sau PAID"] --> CANCELLED(["CANCELLED<br/>OrderCancelled"])
  PAID -. "anulare" .-> cancel
  CANCELLED --> restock["Repune stocul<br/>RestockOnOrderCancelled"]
  CANCELLED --> wasPaid{"Fusese plătită?"}
  wasPaid -- nu --> endC(["CANCELLED<br/>stare finală, nimic de rambursat"])
  wasPaid -- da --> refund["RefundOnOrderCancelled:<br/>rambursare prin furnizor"]
  refund --> refunded{"Furnizorul acceptă<br/>rambursarea?"}
  refunded -- da --> REFUNDED(["REFUNDED<br/>OrderRefunded → notificare<br/>stare finală"])
  refunded -- "nu: plata revine în CAPTURED" --> refundfail["Comanda rămâne CANCELLED<br/>eroarea se loghează"]

  classDef fail fill:#fde8e8,stroke:#c0392b,color:#6b1d14
  classDef good fill:#e6f6ea,stroke:#27ae60,color:#14532d
  class fail,shipfail,refundfail fail
  class PAID,SHIPPED,DELIVERED,REFUNDED good
```

Note:

- `SHIPPED → DELIVERED` se face de ADMIN (`PATCH /orders/:id/status`, rulat ca `CHANGE_ORDER_STATUS`); `PAID`, `SHIPPED` și `REFUNDED` nu se pot seta prin PATCH, ci doar prin fluxurile lor (plată, expediere, anulare cu rambursare).
- Anularea este posibilă doar din `NEW` și `PAID` (vezi diagrama de stări); `SHIPPED` și `DELIVERED` nu mai pot fi anulate.
- Repunerea stocului și rambursarea sunt abonați ai evenimentului `OrderCancelled` (Observer), deci rulează independent unul de altul.
