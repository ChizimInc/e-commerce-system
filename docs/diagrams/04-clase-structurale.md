# 3b. Diagrame de clase: patternuri structurale (S1–S6)

Fiecare diagrama folosește clasele reale din `src/` și are în titlu fișierul sursă principal. Convenții: `<<interface>>` = interfață TypeScript, `<<abstract>>` = clasă abstractă, `*` după o metodă = abstractă, `$` = statică; `<|..` = implementare, `<|--` = moștenire, `o--` = agregare, `-->` = asociere / folosește.

## S1. Adapter (`payments`, `shipping`)

API-urile externe (simulate) au interfețe incompatibile între ele: Stripe lucrează cu `paymentIntents`, PayPal cu comenzi în doi pași și sume text, curierul rapid cu AWB, poșta cu coduri de eveniment. Fiecare adaptor le aduce la portul stabil al nucleului (`PaymentGateway`, `CourierService`), așa că domeniul nu vede diferențele. `StorePickupCourier` implementează direct portul, fiindcă ridicarea din magazin nu are API extern.

Fișiere: [StripeGateway.ts](../../src/modules/payments/adapters/providers/stripe/StripeGateway.ts), [PayPalGateway.ts](../../src/modules/payments/adapters/providers/paypal/PayPalGateway.ts), [CashOnDeliveryGateway.ts](../../src/modules/payments/adapters/providers/cod/CashOnDeliveryGateway.ts), [FastCourierAdapter.ts](../../src/modules/shipping/adapters/couriers/fast/FastCourierAdapter.ts), [PostOfficeAdapter.ts](../../src/modules/shipping/adapters/couriers/post/PostOfficeAdapter.ts)

```mermaid
---
title: "S1 · Adapter · payments/adapters/providers/* · shipping/adapters/couriers/*"
---
classDiagram
  direction LR
  class PaymentGateway {
    <<interface>>
    +authorize(request) Authorization
    +capture(request) Capture
    +refund(request) Refund
  }
  class StripeGateway
  class PayPalGateway
  class CashOnDeliveryGateway
  class StripeMockApi {
    +paymentIntents.create()
    +paymentIntents.capture()
    +refunds.create()
  }
  class PayPalMockClient {
    +createOrder()
    +authorizeOrder()
    +captureAuthorization()
    +refundCapture()
  }
  class CourierCodApi {
    +registerCodShipment()
    +confirmCashCollected()
    +refundCash()
  }

  PaymentGateway <|.. StripeGateway
  PaymentGateway <|.. PayPalGateway
  PaymentGateway <|.. CashOnDeliveryGateway
  StripeGateway --> StripeMockApi : adaptat
  PayPalGateway --> PayPalMockClient : adaptat
  CashOnDeliveryGateway --> CourierCodApi : adaptat

  class CourierService {
    <<interface>>
    +createShipment(request) CourierShipment
    +track(externalId) CourierTracking
  }
  class FastCourierAdapter
  class PostOfficeAdapter
  class StorePickupCourier
  class FastCourierMock {
    +shipments.book()
    +shipments.status()
  }
  class PostOfficeMock {
    +registerParcel()
    +getParcelEvents()
  }

  CourierService <|.. FastCourierAdapter
  CourierService <|.. PostOfficeAdapter
  CourierService <|.. StorePickupCourier
  FastCourierAdapter --> FastCourierMock : adaptat
  PostOfficeAdapter --> PostOfficeMock : adaptat
```

## S2. Facade (`ordering`)

`CheckoutFacade.checkout()` este singura interfață a clientului (`POST /checkout`) peste un subsistem complex: citirea coșului, lanțul de validare, calculul prețului, plasarea atomică și plata. Fațada doar orchestrează: nu are logică de business proprie, iar fiecare pas e un serviciu existent. Evenimentele pornesc notificările singure.

Fișier: [CheckoutFacade.ts](../../src/modules/ordering/application/CheckoutFacade.ts)

```mermaid
---
title: "S2 · Facade · ordering/application/CheckoutFacade.ts"
---
classDiagram
  direction LR
  class CheckoutRoutes {
    <<adaptor REST>>
    +POST /checkout
  }
  class CheckoutUseCase {
    <<interface>>
    +checkout(principal, options) CheckoutResult
  }
  class CheckoutFacade {
    +checkout(principal, options) CheckoutResult
    -refreshed(principal, placed) Order
  }
  class OrderUseCases {
    <<interface>>
    +placeOrder(principal, input) Order
    +getOrder(principal, orderId) Order
  }
  class OrderService
  class OrderPayments {
    <<interface>>
    +pay(principal, orderId) PaymentReceipt
  }
  class PaymentsOrderPayments
  class PayOrderUseCase {
    <<interface>>
    +execute(principal, orderId) Payment
  }
  class PayOrder
  class CheckoutResult {
    +string outcome
    +steps CheckoutStep[]
    +failure CheckoutFailure
  }

  CheckoutRoutes --> CheckoutUseCase
  CheckoutUseCase <|.. CheckoutFacade
  CheckoutFacade --> OrderUseCases : 1 plasează comanda
  CheckoutFacade --> OrderPayments : 2 plătește
  OrderUseCases <|.. OrderService
  OrderPayments <|.. PaymentsOrderPayments
  PaymentsOrderPayments --> PayOrderUseCase
  PayOrderUseCase <|.. PayOrder
  CheckoutFacade ..> CheckoutResult : întoarce
```

## S3. Decorator (`ordering`)

Prețul unei comenzi se compune din modificatori combinabili: `BasePrice` (suma liniilor) → reducere → livrare → TVA. Toți implementează aceeași interfață `PriceCalculator` și își ajustează rezultatul peste cel al calculatorului învelit. Ordinea contează (livrarea se taxează, deci intră înainte de TVA) și o stabilește `priceCalculatorFor(...)`.

Fișiere: [PriceCalculator.ts](../../src/modules/ordering/domain/pricing/PriceCalculator.ts), [PricingPolicy.ts](../../src/modules/ordering/domain/pricing/PricingPolicy.ts)

```mermaid
---
title: "S3 · Decorator · ordering/domain/pricing/PriceCalculator.ts"
---
classDiagram
  direction TB
  class PriceCalculator {
    <<interface>>
    +calculate() PriceBreakdown
  }
  class BasePrice {
    -OrderItem[] items
    +calculate() PriceBreakdown
  }
  class PriceDecorator {
    <<abstract>>
    #PriceCalculator inner
    +calculate() PriceBreakdown
    #decorate(price) PriceBreakdown*
  }
  class DiscountDecorator {
    -DiscountTier[] tiers
    #decorate(price) PriceBreakdown
  }
  class ShippingDecorator {
    -ShippingPricing pricing
    #decorate(price) PriceBreakdown
  }
  class VatDecorator {
    -number ratePercent
    #decorate(price) PriceBreakdown
  }
  class PriceBreakdown {
    +Money subtotal
    +Money discount
    +Money shipping
    +Money vat
    +Money total
  }
  class ShippingPricing {
    <<interface>>
    +costFor(request) Money
  }

  PriceCalculator <|.. BasePrice
  PriceCalculator <|.. PriceDecorator
  PriceDecorator <|-- DiscountDecorator
  PriceDecorator <|-- ShippingDecorator
  PriceDecorator <|-- VatDecorator
  PriceDecorator o-- PriceCalculator : inner
  ShippingDecorator --> ShippingPricing
  PriceCalculator ..> PriceBreakdown : produce
```

## S4. Proxy (`catalog`)

Două proxy-uri, ambele peste interfețe existente, fără a modifica obiectele reale:

- **`CachingProductRepository`** (proxy cu cache, NFR6): implementează `ProductRepository`, servește citirile repetate din memorie (TTL, număr maxim de intrări) și invalidează la scriere;
- **`AuthorizationProxy`** (proxy de protecție, NFR5): implementează `CatalogAdminService` și verifică rolul `ADMIN` înainte de a delega, independent de middleware-ul HTTP.

Fișiere: [CachingProductRepository.ts](../../src/modules/catalog/adapters/persistence/CachingProductRepository.ts), [AuthorizationProxy.ts](../../src/modules/catalog/application/AuthorizationProxy.ts)

```mermaid
---
title: "S4 · Proxy · catalog/adapters/persistence/CachingProductRepository.ts · catalog/application/AuthorizationProxy.ts"
---
classDiagram
  direction LR
  class ProductRepository {
    <<interface>>
    +findById(id) Product
    +findMany(filter) Page
    +save(product) void
    +adjustStock(id, delta) Product
  }
  class PrismaProductRepository
  class CachingProductRepository {
    -ProductRepository target
    -Map byId
    -Map lists
    +evict(ids) void
  }
  class CatalogAdminService {
    <<interface>>
    +createProduct(input) Product
    +updateProduct(id, input) Product
    +deleteProduct(id) void
  }
  class CatalogAdminUseCases
  class AuthorizationProxy {
    -CatalogAdminService target
    -Principal principal
    -guard(operation, action)
  }

  ProductRepository <|.. PrismaProductRepository
  ProductRepository <|.. CachingProductRepository
  CachingProductRepository o-- ProductRepository : target
  CatalogAdminService <|.. CatalogAdminUseCases
  CatalogAdminService <|.. AuthorizationProxy
  AuthorizationProxy o-- CatalogAdminService : target
```

## S5. Composite (`catalog`)

`Product` (frunză) și `Bundle` (compus) implementează aceeași interfață `CatalogItem`, deci coșul, comanda și catalogul le tratează uniform: `getPrice()`, `availableStock()` și `stockRequirements()` se calculează recursiv. Un pachet conține componente care sunt, la rândul lor, `CatalogItem` (produse sau alte pachete).

Fișiere: [CatalogItem.ts](../../src/modules/catalog/domain/CatalogItem.ts), [Product.ts](../../src/modules/catalog/domain/Product.ts), [Bundle.ts](../../src/modules/catalog/domain/Bundle.ts)

```mermaid
---
title: "S5 · Composite · catalog/domain/CatalogItem.ts · Product.ts · Bundle.ts"
---
classDiagram
  direction TB
  class CatalogItem {
    <<interface>>
    +string id
    +string name
    +getPrice() Money
    +availableStock() number
    +stockRequirements() StockRequirement[]
  }
  class Product {
    <<Leaf>>
    +Money price
    +number stock
    +getPrice() Money
    +availableStock() number
    +stockRequirements() StockRequirement[]
  }
  class Bundle {
    <<Composite>>
    +number discountPercent
    +BundleComponent[] components
    +getPrice() Money
    +availableStock() number
    +stockRequirements() StockRequirement[]
  }
  class BundleComponent {
    +CatalogItem item
    +number quantity
  }

  CatalogItem <|.. Product
  CatalogItem <|.. Bundle
  Bundle *-- BundleComponent : components
  BundleComponent o-- CatalogItem : item
```

## S6. Bridge (`notifications`)

Fără Bridge ar fi nevoie de câte o clasă pentru fiecare combinație tip de notificare × canal. Aici cele două ierarhii variază independent: **abstracția** `Notification` (ce se spune: `OrderStatusNotification`, `PromoNotification`) ține o referință la **implementorul** `NotificationChannel` (unde se trimite: email, SMS, push), pe care îl folosește fără să-i cunoască clasa concretă.

Fișiere: [Notification.ts](../../src/modules/notifications/domain/Notification.ts), [NotificationChannel.ts](../../src/modules/notifications/domain/NotificationChannel.ts), [channels/](../../src/modules/notifications/adapters/channels)

```mermaid
---
title: "S6 · Bridge · notifications/domain/Notification.ts · NotificationChannel.ts"
---
classDiagram
  direction LR
  class Notification {
    <<abstract>>
    #NotificationChannel channel
    +content() NotificationContent*
    +send(recipientId) DeliveryReceipt
  }
  class OrderStatusNotification {
    -OrderStatusUpdate update
    +content() NotificationContent
  }
  class PromoNotification {
    -PromoDetails promo
    +content() NotificationContent
  }
  class NotificationChannel {
    <<interface>>
    +ChannelType type
    +deliver(recipientId, content) DeliveryReceipt
  }
  class OutboxChannel {
    <<abstract>>
    #render(content) RenderedMessage*
  }
  class EmailChannel
  class SmsChannel
  class PushChannel

  Notification <|-- OrderStatusNotification
  Notification <|-- PromoNotification
  Notification o-- NotificationChannel : channel (puntea)
  NotificationChannel <|.. OutboxChannel
  OutboxChannel <|-- EmailChannel
  OutboxChannel <|-- SmsChannel
  OutboxChannel <|-- PushChannel
```
