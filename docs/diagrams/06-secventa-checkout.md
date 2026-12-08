# 4. Diagrama de secvență: checkout complet (`POST /checkout`)

Fluxul de succes și cele două ramuri de eșec, așa cum rulează în cod: `checkout.routes` → `CheckoutFacade` → `OrderService.placeOrder` (coș, catalog, `OrderBuilder` cu `PriceCalculator`, lanțul de validare, plasare atomică, `OrderPlaced`) → `PayOrder` (procesorul furnizorului, `PaymentGateway`) → `OrderService.markPaid` (`OrderPaid`) → răspuns.

Ce se vede în diagramă:

- eroare **înainte de plasare** (validare, stoc; coș gol sau articol inexistent se refuză încă din citirea coșului și construirea comenzii, cu 422 `INVALID_ORDER` / 404): se propagă neschimbată, cu formatul obișnuit de eroare, și nu rămâne nimic în urmă;
- plata refuzată sau eșuată: **comanda rămâne `NEW`** cu stocul rezervat, iar răspunsul este **402** `PAYMENT_FAILED` (plata se poate relua prin `POST /orders/:id/payment`);
- notificările pornesc singure, ca abonați ai evenimentelor de pe `EventBus` (Observer): `ordering` nu apelează modulul `notifications`.

Fișiere: [checkout.routes.ts](../../src/modules/ordering/adapters/http/checkout.routes.ts), [CheckoutFacade.ts](../../src/modules/ordering/application/CheckoutFacade.ts), [OrderService.ts](../../src/modules/ordering/application/OrderService.ts), [OrderBuilder.ts](../../src/modules/ordering/domain/OrderBuilder.ts), [PriceCalculator.ts](../../src/modules/ordering/domain/pricing/PriceCalculator.ts), [PrismaOrderPlacement.ts](../../src/modules/ordering/adapters/persistence/PrismaOrderPlacement.ts), [PayOrder.ts](../../src/modules/payments/application/PayOrder.ts), [AbstractPaymentProcessor.ts](../../src/modules/payments/application/AbstractPaymentProcessor.ts)

```mermaid
---
title: "Checkout complet · POST /checkout"
config:
  sequence:
    mirrorActors: false
    wrap: true
---
sequenceDiagram
  autonumber
  actor C as Client
  participant API as API Express<br/>(authenticate,<br/>checkout.routes)
  participant F as CheckoutFacade
  participant O as OrderService
  participant B as OrderBuilder<br/>+ PriceCalculator
  participant V as Lanț de validare<br/>(Chain of<br/>Responsibility)
  participant P as OrderPlacement<br/>(Prisma,<br/>tranzacție)
  participant E as EventBus
  participant N as Notificări<br/>(OrderStatusNotifier)
  participant Y as PayOrder<br/>+ procesor de plată<br/>(Template Method)
  participant G as PaymentGateway<br/>(Stripe, PayPal, COD)

  C->>API: POST /checkout (Bearer JWT, address, deliveryMethod, paymentMethod)
  API->>API: authenticate + requireAuth (JWT → Principal), checkoutSchema.parse
  API->>F: checkout(principal, options)

  rect rgb(232, 244, 253)
    Note over F,P: Pasul 1 · plasarea comenzii
    F->>O: placeOrder(principal, options)
    O->>O: citește coșul (CartServiceSource) și articolele din catalog (CatalogOrderLookup): preț, stoc
    O->>B: forOrder(id) ... pricing(policy).build()
    B->>B: BasePrice → DiscountDecorator → ShippingDecorator → VatDecorator, calculate()
    B-->>O: Order în starea NEW, cu PriceBreakdown
    O->>V: validate(context)
    Note over O,V: Stock → Address → AmountLimit → FraudCheck (Validator)
    break validarea refuză (409 INSUFFICIENT_STOCK, 422, 429)
      V-->>O: DomainError
      O-->>API: eroarea se propagă prin fațadă
      API-->>C: 409, 422 sau 429, nimic modificat
    end
    V-->>O: ok
    O->>P: place(order, stock, cartLines)
    Note over O,P: o singură tranzacție: scade stocul (doar dacă stoc ≥ cantitate), inserează comanda, șterge liniile din coș
    break stoc epuizat între timp sau coș modificat
      P-->>O: ConflictError (INSUFFICIENT_STOCK sau CART_CHANGED)
      O-->>API: eroarea se propagă prin fațadă
      API-->>C: 409, tranzacția anulată
    end
    P-->>O: ok (commit)
    O->>E: publish(OrderPlaced)
    E->>N: handle(OrderPlaced)
    Note over E,N: canal ales din preferințe (Factory Method) → OrderStatusNotification.send (Bridge) → outbox
    N-->>E: ok (erorile se loghează, nu se propagă)
    E-->>O: ok
    O-->>F: Order (NEW)
  end

  rect rgb(240, 250, 240)
    Note over F,G: Pasul 2 · plata
    F->>Y: pay(principal, orderId) prin PaymentsOrderPayments
    Y->>Y: găsește comanda (PayableOrders), revendică plata: insert Payment PENDING cu cheia pay:orderId
    Y->>Y: process(payment) pe procesorul ales de PaymentProviders.forMethod(metoda): validate(payment)
    Y->>G: authorize(request)
    alt furnizorul acceptă plata
      G-->>Y: externalId
      Y->>G: capture(request)
      G-->>Y: externalId
      Y->>Y: record(payment), Payment CAPTURED
      Y->>O: markPaid(orderId) prin PayableOrders → OrderSettlement
      O->>O: transitionTo(PAID) și updateStatus cu concurență optimistă
      O->>E: publish(OrderPaid)
      E->>N: handle(OrderPaid)
      N-->>E: ok
      E-->>O: ok
      O-->>Y: Order (PAID)
      Y-->>F: PaymentReceipt
      F->>O: getOrder(principal, orderId)
      O-->>F: Order (PAID)
      F-->>API: CheckoutResult, outcome PAID
      API-->>C: 201 Created (outcome PAID, order, steps, payment)
    else plata e refuzată sau furnizorul dă eroare
      G-->>Y: PaymentDeclinedError sau PaymentProviderError
      Y->>Y: recordFailure, Payment DECLINED sau FAILED
      Y-->>F: eroarea (PAYMENT_DECLINED, PAYMENT_PROVIDER_ERROR, ...)
      F->>O: getOrder(principal, orderId)
      O-->>F: Order (rămâne NEW, stoc rezervat)
      F-->>API: CheckoutResult, outcome PAYMENT_FAILED
      API-->>C: 402 (outcome PAYMENT_FAILED, failure, order NEW)
    end
  end
```
