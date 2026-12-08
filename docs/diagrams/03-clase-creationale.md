# 3a. Diagrame de clase: patternuri creaționale (C1–C4)

Fiecare diagrama folosește clasele reale din `src/` și are în titlu fișierul sursă principal. Convenții: `<<interface>>` = interfață TypeScript, `<<abstract>>` = clasă abstractă, `*` după o metodă = abstractă, `$` = statică; `..>` = „creează / folosește”, `<|--` = moștenire, `<|..` = implementare.

## C1. Factory Method (`notifications`)

Codul client (`NotificationChannels` / `NotificationService`) cere un canal după tip și nu știe ce clasă concretă se instanțiază: metoda-fabrică `createChannel()` o implementează fiecare subclasă. Operația creatorului, `channel()`, verifică și că fabrica produce canalul promis de `type`.

Fișiere: [NotificationChannelFactory.ts](../../src/modules/notifications/domain/NotificationChannelFactory.ts), [channelFactories.ts](../../src/modules/notifications/adapters/channels/channelFactories.ts), [NotificationChannels.ts](../../src/modules/notifications/application/NotificationChannels.ts)

```mermaid
---
title: "C1 · Factory Method · notifications/domain/NotificationChannelFactory.ts"
---
classDiagram
  direction LR
  class NotificationChannelFactory {
    <<abstract>>
    +ChannelType type*
    +createChannel() NotificationChannel*
    +channel() NotificationChannel
  }
  class EmailChannelFactory {
    +createChannel() NotificationChannel
  }
  class SmsChannelFactory {
    +createChannel() NotificationChannel
  }
  class PushChannelFactory {
    +createChannel() NotificationChannel
  }
  class NotificationChannel {
    <<interface>>
    +ChannelType type
    +deliver(recipientId, content) DeliveryReceipt
  }
  class OutboxChannel {
    <<abstract>>
    #render(content) RenderedMessage*
    +deliver(recipientId, content) DeliveryReceipt
  }
  class EmailChannel
  class SmsChannel
  class PushChannel
  class NotificationChannels {
    +createChannel(type) NotificationChannel
  }
  class NotificationService {
    +notifyOrderStatus(update) void
  }

  NotificationChannelFactory <|-- EmailChannelFactory
  NotificationChannelFactory <|-- SmsChannelFactory
  NotificationChannelFactory <|-- PushChannelFactory
  NotificationChannel <|.. OutboxChannel
  OutboxChannel <|-- EmailChannel
  OutboxChannel <|-- SmsChannel
  OutboxChannel <|-- PushChannel
  EmailChannelFactory ..> EmailChannel : creează
  SmsChannelFactory ..> SmsChannel : creează
  PushChannelFactory ..> PushChannel : creează
  NotificationChannels o-- NotificationChannelFactory : byType
  NotificationService --> NotificationChannels
```

## C2. Abstract Factory (`payments`)

Fiecare furnizor are o fabrică ce produce o **familie** de obiecte compatibile (gateway + procesor de rambursări + verificator de webhook), ca părțile unui furnizor să nu fie amestecate cu ale altuia. Diagrama e împărțită în două ca să rămână lizibilă: (a) structura patternului, (b) familiile concrete.

Fișiere: [PaymentProviderFactory.ts](../../src/modules/payments/ports/out/PaymentProviderFactory.ts), [StripeFactory.ts](../../src/modules/payments/adapters/providers/stripe/StripeFactory.ts), [PayPalFactory.ts](../../src/modules/payments/adapters/providers/paypal/PayPalFactory.ts), [CashOnDeliveryFactory.ts](../../src/modules/payments/adapters/providers/cod/CashOnDeliveryFactory.ts), [PaymentProviders.ts](../../src/modules/payments/application/PaymentProviders.ts)

### (a) Structura: fabrica abstractă și interfețele produselor

```mermaid
---
title: "C2a · Abstract Factory · payments/ports/out/PaymentProviderFactory.ts"
---
classDiagram
  direction LR
  class PaymentProviders {
    +forMethod(method) ProviderServices
    +forProvider(provider) ProviderServices
  }
  class PaymentProviderFactory {
    <<interface>>
    +PaymentProvider provider
    +PaymentMethod method
    +createGateway() PaymentGateway
    +createRefundProcessor() RefundProcessor
    +createWebhookVerifier() WebhookVerifier
  }
  class StripeFactory
  class PayPalFactory
  class CashOnDeliveryFactory
  class PaymentGateway {
    <<interface>>
    +authorize(request) Authorization
    +capture(request) Capture
    +refund(request) Refund
  }
  class RefundProcessor {
    <<interface>>
    +refund(payment) Refund
  }
  class WebhookVerifier {
    <<interface>>
    +verify(rawBody, headers) PaymentWebhookEvent
  }

  PaymentProviders --> PaymentProviderFactory : primește lista de fabrici
  PaymentProviderFactory <|.. StripeFactory
  PaymentProviderFactory <|.. PayPalFactory
  PaymentProviderFactory <|.. CashOnDeliveryFactory
  PaymentProviderFactory ..> PaymentGateway : creează
  PaymentProviderFactory ..> RefundProcessor : creează
  PaymentProviderFactory ..> WebhookVerifier : creează
```

### (b) Familiile concrete: ce produce fiecare fabrică

Stereotipul din fiecare clasă (`<<PaymentGateway>>` etc.) arată ce interfață implementează produsul. `GatewayRefundProcessor` e rambursarea standard, folosită de Stripe și de ramburs; PayPal o extinde cu fereastra sa de 180 de zile.

```mermaid
---
title: "C2b · Abstract Factory · familiile Stripe / PayPal / ramburs (payments/adapters/providers/)"
---
classDiagram
  direction LR
  class StripeFactory
  class PayPalFactory
  class CashOnDeliveryFactory
  class StripeGateway {
    <<PaymentGateway>>
  }
  class StripeWebhookVerifier {
    <<WebhookVerifier>>
  }
  class PayPalGateway {
    <<PaymentGateway>>
  }
  class PayPalWebhookVerifier {
    <<WebhookVerifier>>
  }
  class CashOnDeliveryGateway {
    <<PaymentGateway>>
  }
  class CashOnDeliveryWebhookVerifier {
    <<WebhookVerifier>>
  }
  class GatewayRefundProcessor {
    <<RefundProcessor>>
  }
  class PayPalRefundProcessor {
    <<RefundProcessor>>
  }

  StripeFactory ..> StripeGateway
  StripeFactory ..> GatewayRefundProcessor
  StripeFactory ..> StripeWebhookVerifier
  PayPalFactory ..> PayPalGateway
  PayPalFactory ..> PayPalRefundProcessor
  PayPalFactory ..> PayPalWebhookVerifier
  CashOnDeliveryFactory ..> CashOnDeliveryGateway
  CashOnDeliveryFactory ..> GatewayRefundProcessor
  CashOnDeliveryFactory ..> CashOnDeliveryWebhookVerifier
  GatewayRefundProcessor <|-- PayPalRefundProcessor
```

## C3. Builder (`ordering`)

O comandă are mulți parametri (client, articole, adresă, livrare, plată, politică de preț). `OrderBuilder` o construiește pas cu pas (interfață fluentă) și o validează la `build()`: dacă lipsește ceva, eroarea listează tot ce lipsește (`INVALID_ORDER`). La `build()` calculează și prețul, prin lanțul de decoratori.

Fișier: [OrderBuilder.ts](../../src/modules/ordering/domain/OrderBuilder.ts)

```mermaid
---
title: "C3 · Builder · ordering/domain/OrderBuilder.ts"
---
classDiagram
  direction LR
  class OrderService {
    +placeOrder(principal, input) Order
  }
  class OrderBuilder {
    -string customerId
    -OrderItem[] items
    -Address address
    -DeliveryMethod deliveryMethod
    -PaymentMethod paymentMethod
    -PricingPolicy policy
    -Date createdAt
    +forOrder(id) OrderBuilder$
    +customer(customerId) OrderBuilder
    +addItem(item) OrderBuilder
    +addItems(items) OrderBuilder
    +shippingAddress(address) OrderBuilder
    +delivery(method) OrderBuilder
    +payment(method) OrderBuilder
    +pricing(policy) OrderBuilder
    +placedAt(date) OrderBuilder
    +build() Order
  }
  class Order {
    +create(props) Order$
    +PriceBreakdown price
    +status OrderStatus
  }
  class OrderItem {
    +create(props) OrderItem$
    +lineTotal() Money
  }
  class Address {
    +of(props) Address$
  }
  class PricingPolicy {
    <<interface>>
    +number vatPercent
    +DiscountTier[] discountTiers
  }
  class PriceCalculator {
    <<interface>>
    +calculate() PriceBreakdown
  }

  OrderService ..> OrderBuilder : pas cu pas, apoi build()
  OrderBuilder ..> Order : build() creează comanda NEW
  OrderBuilder o-- OrderItem : items
  OrderBuilder o-- Address
  OrderBuilder o-- PricingPolicy
  OrderBuilder ..> PriceCalculator : priceCalculatorFor(...).calculate()
```

## C4. Prototype (`ordering` și `cart`)

Re-comanda (FR11) pornește de la o comandă existentă. `Order.clone()` face o copie profundă (liniile se copiază prin `OrderItem.copy()`, fără identitatea veche, cu stare nouă `NEW`), apoi liniile se reîmprospătează cu prețul și stocul curente; `Cart.clone()` dă un coș nou cu aceleași linii. Nu există o interfață comună `Prototype`: fiecare clasă expune propria operație de clonare.

Fișiere: [Order.ts](../../src/modules/ordering/domain/Order.ts), [OrderItem.ts](../../src/modules/ordering/domain/OrderItem.ts), [Cart.ts](../../src/modules/cart/domain/Cart.ts), [ReorderOrder.ts](../../src/modules/ordering/application/ReorderOrder.ts), [CartService.ts](../../src/modules/cart/application/CartService.ts)

```mermaid
---
title: "C4 · Prototype · ordering/domain/Order.ts · cart/domain/Cart.ts"
---
classDiagram
  direction LR
  class ReorderOrder {
    +reorder(principal, orderId, options) ReorderResult
  }
  class Order {
    +clone(newId, createdAt) Order
  }
  class OrderItem {
    +copy() OrderItem
  }
  class ReorderCart {
    <<interface>>
    +replace(userId, lines, options) ReorderedCart
  }
  class CartServiceReorderCart
  class CartService {
    +replaceItems(userId, items, options) PricedCart
  }
  class Cart {
    +clone(newId) Cart
  }

  ReorderOrder ..> Order : source.clone(newId, now)
  Order *-- OrderItem : items, copy() pe fiecare linie
  ReorderOrder --> ReorderCart : replace(...)
  ReorderCart <|.. CartServiceReorderCart
  CartServiceReorderCart --> CartService
  CartService ..> Cart : template.clone(id)
```
