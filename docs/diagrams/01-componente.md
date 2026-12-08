# 1. Diagrama de componente: module, porturi și adaptoare

Diagramele de mai jos descriu structura **reală** din `src/` (citită din cod, nu din plan). Toate pornesc de la aceeași regulă a arhitecturii hexagonale: **dependențele de cod indică spre nucleu** (`adapters → application → domain`). Regula este verificată automat de [`tests/unit/architecture.test.ts`](../../tests/unit/architecture.test.ts): `domain/`, `application/` și `ports/` nu importă adaptoare, Express, Prisma sau alt modul.

Convenții pentru diagramele pe module (1.2 – 1.8):

- **cutia „Nucleu”** conține porturile (interfețe) și serviciile care le implementează / le folosesc;
- săgeată continuă `-->` = „depinde de / apelează”; săgeată punctată `-.->` = „implementează”;
- toate săgețile intră spre porturi, deci nicio dependență nu iese din nucleu spre un adaptor;
- porturile `in` sunt apelate de adaptoarele de intrare (REST); porturile `out` sunt implementate de adaptoarele de ieșire (persistență, furnizori externi, alte module).

## 1.1 Modulele și dependențele dintre ele

Un modul nu importă interioarele altui modul. Legătura se face printr-un **adaptor anti-corruption** din `adapters/<alt-modul>/`, care implementează un port `out` al modulului consumator peste portul `in` al modulului furnizor. Săgețile arată cine depinde de cine (consumator → furnizor). Notificările nu depind de `ordering`: primesc evenimente prin `EventBus`.

```mermaid
---
title: "Module și dependențe între ele (consumator → furnizor)"
---
flowchart TB
  HTTP["infrastructure/http<br/>Express · JWT · OpenAPI"]
  CR["composition-root.ts<br/>DI manual"]

  subgraph M["Module (src/modules)"]
    direction TB
    identity["identity"]
    catalog["catalog"]
    cart["cart"]
    ordering["ordering"]
    payments["payments"]
    shipping["shipping"]
    notifications["notifications"]
    admin["admin"]
  end

  BUS(["shared/EventBus<br/>(Observer)"])

  CR -. "asamblează<br/>și leagă" .-> M
  HTTP -- "TokenService.verify" --> identity

  cart -- "CatalogLookup" --> catalog
  ordering -- "OrderCatalog" --> catalog
  ordering -- "CartSource · ReorderCart" --> cart
  ordering -- "OrderPayments" --> payments
  ordering -- "ShippingPricing" --> shipping
  payments -- "PayableOrders" --> ordering
  shipping -- "ShippableOrders" --> ordering
  shipping -- "QuotableCart" --> cart
  admin -- "ProductAdministration" --> catalog
  admin -- "OrderAdministration" --> ordering

  ordering -. "publică OrderPlaced,<br/>OrderPaid, ..." .-> BUS
  BUS -. "abonat" .-> notifications
  BUS -. "abonat: RefundOnOrderCancelled" .-> payments
```

Observații despre graf:

- `ordering ⇄ payments` și `ordering ⇄ shipping` sunt dependențe reciproce **doar la nivel de modul**: fiecare parte vede cealaltă printr-un port îngust și un adaptor propriu (de exemplu `PaymentsOrderPayments` în `ordering`, `OrderSettlementPayableOrders` în `payments`), deci nu există cicluri de import între straturile interioare.
- `payments` este și abonat al evenimentelor (`OrderCancelled` → rambursare), iar `ordering` se abonează la propriile evenimente (`RestockOnOrderCancelled`).
- `admin` mai înfășoară și `OrderUseCases` (`CommandBackedOrderUseCases`), ca `PATCH /orders/:id/status` să treacă prin comenzile de administrare.

## 1.2 `catalog`, `cart` și `identity`: porturi și adaptoare

```mermaid
flowchart LR
  subgraph IN["Adaptoare de intrare"]
    direction TB
    catRoutes["catalog.routes<br/>(Express)"]
    cartRoutes["cart.routes<br/>(Express)"]
    authRoutes["auth.routes<br/>(Express)"]
  end

  subgraph CORE["Nucleu: porturi și servicii"]
    direction TB
    pCatQ(["in: CatalogQueries"])
    pCatA(["in: CatalogAdminService"])
    pCartU(["in: CartUseCases"])
    pAuthU(["in: AuthUseCases"])
    pCatLookup(["out: CatalogLookup"])
    pProdRepo(["out: ProductRepository<br/>Category / Bundle repository"])
    pCartRepo(["out: CartRepository"])
    pUserRepo(["out: UserRepository<br/>PasswordHasher · TokenService"])
    svcCat["CatalogQueryService<br/>CatalogAdminUseCases"]
    svcCart["CartService"]
    svcAuth["AuthService"]
  end

  subgraph OUT["Adaptoare de ieșire"]
    direction TB
    adPersist["Prisma* · InMemory*<br/>(+ CachingProductRepository)"]
    adLookup["cart/adapters/catalog<br/>CatalogItemLookup"]
    adSec["identity/adapters/security<br/>BcryptPasswordHasher · JwtTokenService"]
  end

  catRoutes --> pCatQ
  catRoutes --> pCatA
  cartRoutes --> pCartU
  authRoutes --> pAuthU

  svcCat -.-> pCatQ
  svcCat -.-> pCatA
  svcCart -.-> pCartU
  svcAuth -.-> pAuthU
  svcCat --> pProdRepo
  svcCart --> pCartRepo
  svcCart --> pCatLookup
  svcAuth --> pUserRepo

  adPersist -.-> pProdRepo
  adPersist -.-> pCartRepo
  adPersist -.-> pUserRepo
  adLookup -.-> pCatLookup
  adSec -.-> pUserRepo
  adLookup --> pCatQ
```

`CatalogItemLookup` este un adaptor anti-corruption: implementează portul `out` `CatalogLookup` al coșului și îl servește apelând portul `in` `CatalogQueries` al catalogului.

## 1.3 `ordering`: adaptoare de intrare și porturi `in`

Modulul `ordering` expune șase porturi `in`: trei sunt folosite de REST (`OrderUseCases`, `CheckoutUseCase`, `ReorderUseCase`), iar `OrderSettlement`, `OrderFulfillment` și `OrderAdministration` sunt folosite de alte module (prin adaptoarele lor anti-corruption).

```mermaid
flowchart LR
  subgraph IN["Adaptoare de intrare"]
    direction TB
    ordRoutes["orders.routes<br/>(Express)"]
    chkRoutes["checkout.routes<br/>(Express)"]
    cmdOrd["admin: CommandBackedOrderUseCases<br/>(înfășoară OrderUseCases)"]
    acPay["payments: OrderSettlementPayableOrders"]
    acShip["shipping: OrderFulfillmentShippableOrders"]
    acAdm["admin: OrdersOrderAdministration"]
  end

  subgraph CORE["Nucleu: ordering"]
    direction TB
    pOrdU(["in: OrderUseCases"])
    pChk(["in: CheckoutUseCase"])
    pRe(["in: ReorderUseCase"])
    pSet(["in: OrderSettlement"])
    pFul(["in: OrderFulfillment"])
    pAdm(["in: OrderAdministration"])
    svcOrd["OrderService"]
    svcChk["CheckoutFacade"]
    svcRe["ReorderOrder"]
  end

  ordRoutes --> cmdOrd
  cmdOrd --> pOrdU
  ordRoutes --> pRe
  chkRoutes --> pChk
  acPay --> pSet
  acShip --> pFul
  acAdm --> pAdm

  svcOrd -.-> pOrdU
  svcOrd -.-> pSet
  svcOrd -.-> pFul
  svcOrd -.-> pAdm
  svcChk -.-> pChk
  svcRe -.-> pRe
```

## 1.4 `ordering`: porturi `out` și adaptoare de ieșire

Serviciile sunt grupate într-un singur nod: `OrderService` folosește `OrderRepository`, `OrderPlacement`, `StockRestoration`, `CartSource`, `OrderCatalog` și `ShippingPricing`; `ReorderOrder` folosește `OrderRepository`, `OrderCatalog` și `ReorderCart`; `CheckoutFacade` folosește doar `OrderUseCases` și `OrderPayments`.

```mermaid
---
title: "ordering: porturi out și adaptoare de ieșire"
---
flowchart LR
  subgraph CORE["Nucleu: ordering"]
    direction TB
    svc["OrderService<br/>ReorderOrder<br/>CheckoutFacade"]
    pRepo(["out: OrderRepository"])
    pPlace(["out: OrderPlacement"])
    pRest(["out: StockRestoration"])
    pCart(["out: CartSource · ReorderCart"])
    pCat(["out: OrderCatalog"])
    pPay(["out: OrderPayments"])
    pShip(["domain: ShippingPricing"])
  end

  subgraph OUT["Adaptoare de ieșire"]
    direction TB
    adPersist["Prisma* · InMemory*<br/>repository · placement<br/>restoration"]
    adCart["cart: CartServiceSource<br/>CartServiceReorderCart"]
    adCat["catalog: CatalogOrderLookup"]
    adPay["payments: PaymentsOrderPayments"]
    adShip["shipping: ShippingCostQuotesPricing"]
  end

  svc --> pRepo
  svc --> pPlace
  svc --> pRest
  svc --> pCart
  svc --> pCat
  svc --> pPay
  svc --> pShip

  adPersist -.-> pRepo
  adPersist -.-> pPlace
  adPersist -.-> pRest
  adCart -.-> pCart
  adCat -.-> pCat
  adPay -.-> pPay
  adShip -.-> pShip
```

Notă: `OrderPlacement` (adaptorul Prisma) face scăderea de stoc, inserarea comenzii și golirea liniilor din coș într-o **singură tranzacție**; `ShippingPricing` este un port al domeniului (`domain/pricing/`), folosit de `ShippingDecorator`.

## 1.5 `payments`: porturi și adaptoare

```mermaid
flowchart LR
  subgraph IN["Adaptoare de intrare"]
    direction TB
    payRoutes["payments.routes<br/>(Express, webhook-uri)"]
  end

  subgraph CORE["Nucleu: payments"]
    direction TB
    pPayU(["in: PayOrderUseCase<br/>GetOrderPaymentUseCase<br/>PaymentWebhookUseCase"])
    svcPay["PayOrder · HandlePaymentWebhook<br/>RefundPayment · RefundOnOrderCancelled"]
    svcProv["PaymentProviders<br/>+ AbstractPaymentProcessor"]
    pFac(["out: PaymentProviderFactory"])
    pGate(["out: PaymentGateway<br/>RefundProcessor · WebhookVerifier"])
    pRepo(["out: PaymentRepository"])
    pOrd(["out: PayableOrders"])
  end

  subgraph OUT["Adaptoare de ieșire"]
    direction TB
    adFac["StripeFactory · PayPalFactory<br/>CashOnDeliveryFactory"]
    adGate["StripeGateway · PayPalGateway<br/>CashOnDeliveryGateway (+ mock-urile lor)"]
    adRepo["PrismaPaymentRepository<br/>InMemoryPaymentRepository"]
    adOrd["ordering: OrderSettlementPayableOrders"]
  end

  payRoutes --> pPayU
  svcPay -.-> pPayU
  svcPay --> svcProv
  svcPay --> pRepo
  svcPay --> pOrd
  svcProv --> pFac
  svcProv --> pGate

  adFac -.-> pFac
  adFac -. "creează" .-> adGate
  adGate -.-> pGate
  adRepo -.-> pRepo
  adOrd -.-> pOrd
```

## 1.6 `shipping`: porturi și adaptoare

```mermaid
flowchart LR
  subgraph IN["Adaptoare de intrare"]
    direction TB
    shipRoutes["shipping.routes<br/>(Express)"]
  end

  subgraph CORE["Nucleu: shipping"]
    direction TB
    pShipU(["in: ShipOrderUseCase · GetOrderShipmentUseCase<br/>QuoteShippingUseCase · ShippingCostQuotes"])
    svcShip["ShipOrder · GetOrderShipment<br/>QuoteCartShipping · ShippingCostService"]
    dirC["CourierDirectory<br/>(metodă de livrare → curier)"]
    pCour(["out: CourierService"])
    pShRepo(["out: ShipmentRepository"])
    pOrd(["out: ShippableOrders"])
    pCart(["out: QuotableCart"])
  end

  subgraph OUT["Adaptoare de ieșire"]
    direction TB
    adCour["FastCourierAdapter · PostOfficeAdapter<br/>StorePickupCourier (+ mock-urile lor)"]
    adRepo["PrismaShipmentRepository<br/>InMemoryShipmentRepository"]
    adOrd["ordering: OrderFulfillmentShippableOrders"]
    adCart["cart: CartUseCasesQuotableCart"]
  end

  shipRoutes --> pShipU
  svcShip -.-> pShipU
  svcShip --> dirC
  dirC --> pCour
  svcShip --> pShRepo
  svcShip --> pOrd
  svcShip --> pCart

  adCour -.-> pCour
  adRepo -.-> pShRepo
  adOrd -.-> pOrd
  adCart -.-> pCart
```

## 1.7 `notifications`: porturi și adaptoare

`notifications` nu are adaptor către `ordering`: abonatul `OrderStatusNotifier` citește evenimentele de pe `EventBus` (contractul minim `OrderLifecycleEvent` e declarat în modul).

```mermaid
flowchart LR
  subgraph IN["Adaptoare de intrare"]
    direction TB
    notRoutes["notifications.routes<br/>(Express)"]
    bus(["shared/EventBus"])
  end

  subgraph CORE["Nucleu: notifications"]
    direction TB
    pNotU(["in: NotificationHistoryUseCase<br/>NotificationPreferencesUseCase"])
    svcHist["NotificationHistoryService<br/>NotificationPreferencesService"]
    obs["OrderStatusNotifier<br/>(abonat)"]
    svcNot["NotificationService<br/>NotificationChannels"]
    pOut(["out: NotificationOutbox"])
    pPref(["out: NotificationPreferenceRepository"])
    dom["domain: Notification (Bridge)<br/>NotificationChannel · NotificationChannelFactory"]
  end

  subgraph OUT["Adaptoare de ieșire"]
    direction TB
    adCh["EmailChannel · SmsChannel · PushChannel<br/>+ fabricile lor (scriu în outbox)"]
    adRepo["Prisma* · InMemory*<br/>outbox și preferințe"]
  end

  notRoutes --> pNotU
  svcHist -.-> pNotU
  svcHist --> pOut
  svcHist --> pPref
  bus --> obs
  obs --> svcNot
  svcNot --> dom
  svcNot --> svcHist

  adCh -.-> dom
  adCh --> pOut
  adRepo -.-> pOut
  adRepo -.-> pPref
```

## 1.8 `admin`: porturi și adaptoare

```mermaid
flowchart LR
  subgraph IN["Adaptoare de intrare"]
    direction TB
    admRoutes["admin.routes<br/>(Express, doar ADMIN)"]
    cmdOrd["CommandBackedOrderUseCases<br/>(orders.routes → comenzi)"]
  end

  subgraph CORE["Nucleu: admin"]
    direction TB
    pAdmU(["in: AdminCommands"])
    inv["AdminCommandInvoker"]
    fac["AdminCommandFactory"]
    cmds["AdminCommand<br/>(5 comenzi concrete)"]
    pHist(["out: CommandHistory"])
    pProd(["out: ProductAdministration"])
    pOrdA(["out: OrderAdministration"])
  end

  subgraph OUT["Adaptoare de ieșire"]
    direction TB
    adHist["PrismaCommandHistory<br/>InMemoryCommandHistory"]
    adProd["catalog: CatalogProductAdministration"]
    adOrd["ordering: OrdersOrderAdministration"]
  end

  admRoutes --> pAdmU
  cmdOrd --> pAdmU
  inv -.-> pAdmU
  inv --> fac
  inv --> pHist
  fac --> cmds
  cmds --> pProd
  cmds --> pOrdA

  adHist -.-> pHist
  adProd -.-> pProd
  adOrd -.-> pOrdA
```
