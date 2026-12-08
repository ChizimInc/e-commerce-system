# 3c. Diagrame de clase: patternuri comportamentale (B1–B6)

Fiecare diagrama folosește clasele reale din `src/` și are în titlu fișierul sursă principal. Convenții: `<<interface>>` = interfață TypeScript, `<<abstract>>` = clasă abstractă, `*` după o metodă = abstractă, `$` = statică; `<|..` = implementare, `<|--` = moștenire, `o--` = agregare, `-->` = asociere / folosește, `..>` = creează / dependență.

## B1. Strategy (`shipping`)

Costul livrării se calculează după algoritmi interschimbabili la runtime, aleși după metoda de livrare a comenzii. `ShippingCostStrategies` (selectorul) alege strategia, iar `ShippingCostCalculator` (contextul) îi delegă calculul fără să știe ce algoritm rulează. O metodă de livrare nouă înseamnă o strategie nouă înregistrată în selector.

Fișier: [ShippingCostStrategy.ts](../../src/modules/shipping/domain/ShippingCostStrategy.ts)

```mermaid
---
title: "B1 · Strategy · shipping/domain/ShippingCostStrategy.ts"
---
classDiagram
  direction LR
  class ShippingCostStrategy {
    <<interface>>
    +DeliveryMethod method
    +cost(request) Money
  }
  class StandardShipping {
    -rates baseCents + freeFromCents
    +cost(request) Money
  }
  class ExpressShipping {
    -rates baseCents + perExtraUnitCents
    +cost(request) Money
  }
  class StorePickup {
    +cost(request) Money
  }
  class ShippingCostCalculator {
    -ShippingCostStrategy strategy
    +calculate(request) Money
  }
  class ShippingCostStrategies {
    -Map byMethod
    +fromRates(rates) ShippingCostStrategies$
    +calculatorFor(method) ShippingCostCalculator
  }
  class ShippingCostService {
    +quote(method, request) Money
  }
  class ShippingCostQuotes {
    <<interface>>
    +quote(method, request) Money
  }

  ShippingCostStrategy <|.. StandardShipping
  ShippingCostStrategy <|.. ExpressShipping
  ShippingCostStrategy <|.. StorePickup
  ShippingCostCalculator o-- ShippingCostStrategy : strategy
  ShippingCostStrategies o-- ShippingCostStrategy : byMethod
  ShippingCostStrategies ..> ShippingCostCalculator : creează
  ShippingCostService --> ShippingCostStrategies
  ShippingCostQuotes <|.. ShippingCostService
```

## B2. State (`ordering`)

`Order` (contextul) deleagă ciclul de viață obiectului-stare curent. `BaseOrderState` refuză implicit orice tranziție cu `INVALID_ORDER_TRANSITION`, iar fiecare stare concretă suprascrie doar tranzițiile pe care le permite, deci nu există `if/switch` mari. Săgețile punctate arată starea întoarsă de fiecare tranziție permisă. `CancelledState` permite `refund()` doar dacă comanda fusese plătită (`wasPaid`).

Fișiere: [OrderState.ts](../../src/modules/ordering/domain/state/OrderState.ts), [state/](../../src/modules/ordering/domain/state), [Order.ts](../../src/modules/ordering/domain/Order.ts)

```mermaid
---
title: "B2 · State · ordering/domain/state/ · ordering/domain/Order.ts"
---
classDiagram
  direction TB
  class Order {
    -OrderState state
    +status OrderStatus
    +pay(at) Order
    +ship() Order
    +deliver() Order
    +cancel() Order
    +refund() Order
    +transitionTo(target, at) Order
  }
  class OrderState {
    <<interface>>
    +OrderStatus status
    +pay() OrderState
    +ship() OrderState
    +deliver() OrderState
    +cancel() OrderState
    +refund() OrderState
  }
  class BaseOrderState {
    <<abstract>>
    +pay() OrderState
    +ship() OrderState
    +deliver() OrderState
    +cancel() OrderState
    +refund() OrderState
  }
  class NewState {
    +pay() OrderState
    +cancel() OrderState
  }
  class PaidState {
    +ship() OrderState
    +cancel() OrderState
  }
  class ShippedState {
    +deliver() OrderState
  }
  class DeliveredState
  class CancelledState {
    -bool wasPaid
    +refund() OrderState
  }
  class RefundedState

  Order o-- OrderState : state
  OrderState <|.. BaseOrderState
  BaseOrderState <|-- NewState
  BaseOrderState <|-- PaidState
  BaseOrderState <|-- ShippedState
  BaseOrderState <|-- DeliveredState
  BaseOrderState <|-- CancelledState
  BaseOrderState <|-- RefundedState
  NewState ..> PaidState : pay
  NewState ..> CancelledState : cancel
  PaidState ..> ShippedState : ship
  PaidState ..> CancelledState : cancel
  ShippedState ..> DeliveredState : deliver
  CancelledState ..> RefundedState : refund
```

## B3. Observer (`shared`, `ordering`, `payments`, `notifications`)

Modulele sunt decuplate prin `EventBus`: `OrderService` publică evenimentele comenzii (după ce tranziția a fost salvată), iar abonații reacționează fără ca `ordering` să-i cunoască: jurnal, repunerea stocului, rambursarea și notificarea clientului. Fiecare abonat se înregistrează cu `register(bus)` în composition root.

Fișiere: [EventBus.ts](../../src/shared/events/EventBus.ts), [InMemoryEventBus.ts](../../src/shared/events/InMemoryEventBus.ts), [OrderEvents.ts](../../src/modules/ordering/domain/events/OrderEvents.ts), [OrderEventLogger.ts](../../src/modules/ordering/application/OrderEventLogger.ts), [RestockOnOrderCancelled.ts](../../src/modules/ordering/application/RestockOnOrderCancelled.ts), [RefundOnOrderCancelled.ts](../../src/modules/payments/application/RefundOnOrderCancelled.ts), [OrderStatusNotifier.ts](../../src/modules/notifications/application/OrderStatusNotifier.ts)

```mermaid
---
title: "B3 · Observer · shared/events/EventBus.ts · InMemoryEventBus.ts"
---
classDiagram
  direction LR
  class EventBus {
    <<interface>>
    +publish(event) void
    +subscribe(type, handler) Unsubscribe
  }
  class InMemoryEventBus {
    -Map handlers
    +publish(event) void
    +subscribe(type, handler) Unsubscribe
  }
  class DomainEvent {
    <<interface>>
    +string type
    +Date occurredAt
  }
  class OrderEvent {
    <<union>>
    OrderPlaced
    OrderPaid
    OrderShipped
    OrderDelivered
    OrderCancelled
    OrderRefunded
  }
  class OrderService {
    -emit(event) void
  }
  class OrderEventLogger {
    +register(bus) void
  }
  class RestockOnOrderCancelled {
    +register(bus) void
    +handle(event) void
  }
  class OrderStatusNotifier {
    +register(bus) void
    +handle(event) void
  }
  class RefundOnOrderCancelled {
    +register(bus) void
    +handle(event) void
  }

  EventBus <|.. InMemoryEventBus
  DomainEvent <|-- OrderEvent
  EventBus ..> DomainEvent
  OrderService --> EventBus : publish
  OrderEventLogger --> EventBus : subscribe, toate evenimentele
  OrderStatusNotifier --> EventBus : subscribe, toate evenimentele
  RestockOnOrderCancelled --> EventBus : subscribe, OrderCancelled
  RefundOnOrderCancelled --> EventBus : subscribe, OrderCancelled
```

## B4. Command (`admin`)

Operațiile de administrare sunt obiecte-comandă cu `execute()` și, unde efectul se poate desface sigur, `undo()`. `AdminCommandInvoker` le rulează și scrie un istoric auditabil în `command_history` (înregistrarea se scrie `PENDING` înainte de efect). Comenzile cu efecte externe (anulare comandă, schimbare de status) moștenesc `IrreversibleCommand` și refuză anularea. `AdminCommandFactory` reconstruiește comanda din istoric, ca `undo` să meargă și după o repornire.

Fișiere: [AdminCommand.ts](../../src/modules/admin/domain/AdminCommand.ts), [commands/](../../src/modules/admin/application/commands), [AdminCommandInvoker.ts](../../src/modules/admin/application/AdminCommandInvoker.ts), [AdminCommandFactory.ts](../../src/modules/admin/application/AdminCommandFactory.ts)

```mermaid
---
title: "B4 · Command · admin/domain/AdminCommand.ts · admin/application/"
---
classDiagram
  direction LR
  class AdminCommand {
    <<interface>>
    +CommandType type
    +bool reversible
    +params() JsonObject
    +execute() CommandOutcome
    +undo(undoState) JsonObject
  }
  class IrreversibleCommand {
    <<abstract>>
    +reversible = false
    +undo(undoState) JsonObject
  }
  class ChangeProductPriceCommand
  class AdjustStockCommand
  class SetProductActiveCommand
  class CancelOrderCommand
  class ChangeOrderStatusCommand
  class AdminCommandInvoker {
    +execute(principal, request) CommandRecord
    +undo(principal, commandId) CommandRecord
    +undoLast(principal) CommandRecord
    +history(principal, query) CommandHistoryPage
  }
  class AdminCommandFactory {
    +fromRequest(request) AdminCommand
    +fromRecord(type, params) AdminCommand
  }
  class CommandHistory {
    <<interface>>
    +begin(record) void
    +finish(id, outcome) void
    +claimUndo(id, by, at) bool
  }
  class ProductAdministration {
    <<interface>>
    +changePrice() PriceChange
    +adjustStock() StockChange
    +setActive() ActiveChange
  }
  class OrderAdministration {
    <<interface>>
    +cancel(orderId) OrderOutcome
    +setStatus(orderId, status) OrderOutcome
  }

  AdminCommand <|.. ChangeProductPriceCommand
  AdminCommand <|.. AdjustStockCommand
  AdminCommand <|.. SetProductActiveCommand
  AdminCommand <|.. IrreversibleCommand
  IrreversibleCommand <|-- CancelOrderCommand
  IrreversibleCommand <|-- ChangeOrderStatusCommand
  AdminCommandInvoker --> AdminCommandFactory
  AdminCommandInvoker --> CommandHistory
  AdminCommandInvoker ..> AdminCommand : execute / undo
  AdminCommandFactory ..> AdminCommand : creează
  ChangeProductPriceCommand --> ProductAdministration
  AdjustStockCommand --> ProductAdministration
  SetProductActiveCommand --> ProductAdministration
  CancelOrderCommand --> OrderAdministration
  ChangeOrderStatusCommand --> OrderAdministration
```

## B5. Chain of Responsibility (`ordering`)

Validarea de checkout este un lanț: `StockValidator → AddressValidator → AmountLimitValidator → FraudCheckValidator`. Fiecare verigă își rulează regula (`check`), apoi pasează contextul următoarei (`next`); prima care aruncă o eroare oprește comanda înainte de orice modificare. Lanțul se asamblează în composition root cu `chainOf(...)`: verigi noi se adaugă sau se reordonează acolo, fără a modifica `OrderService`.

Fișiere: [CheckoutValidator.ts](../../src/modules/ordering/application/validation/CheckoutValidator.ts), [validators.ts](../../src/modules/ordering/application/validation/validators.ts)

```mermaid
---
title: "B5 · Chain of Responsibility · ordering/application/validation/"
---
classDiagram
  direction TB
  class CheckoutValidator {
    <<interface>>
    +validate(context) void
  }
  class AbstractCheckoutValidator {
    <<abstract>>
    -CheckoutValidator next
    +setNext(next) CheckoutValidator
    +validate(context) void
    #check(context) void*
  }
  class StockValidator {
    #check(context) void
  }
  class AddressValidator {
    -Set countries
    #check(context) void
  }
  class AmountLimitValidator {
    -number maxTotalCents
    #check(context) void
  }
  class FraudCheckValidator {
    -FraudRules rules
    #check(context) void
  }
  class CheckoutContext {
    +Order order
    +CheckoutLine[] lines
  }
  class OrderService {
    -CheckoutValidator validation
    +placeOrder(principal, input) Order
  }

  CheckoutValidator <|.. AbstractCheckoutValidator
  AbstractCheckoutValidator o-- CheckoutValidator : next
  AbstractCheckoutValidator <|-- StockValidator
  AbstractCheckoutValidator <|-- AddressValidator
  AbstractCheckoutValidator <|-- AmountLimitValidator
  AbstractCheckoutValidator <|-- FraudCheckValidator
  CheckoutValidator ..> CheckoutContext
  OrderService --> CheckoutValidator : capul lanțului
```

## B6. Template Method (`payments`)

`AbstractPaymentProcessor.process()` fixează fluxul `validate → authorize → capture → record` (metoda-șablon, care nu se suprascrie) și înregistrează `DECLINED` / `FAILED` la orice eșec. Subclasele (`Stripe`, `PayPal`, `CashOnDelivery`) dau doar pașii specifici: regulile furnizorului (`validate`, ex. limita de sumă) și referința trimisă furnizorului (`reference`); `authorize` și `capture` sunt hook-uri cu implementare implicită prin `PaymentGateway`.

Fișiere: [AbstractPaymentProcessor.ts](../../src/modules/payments/application/AbstractPaymentProcessor.ts), [processors/](../../src/modules/payments/application/processors)

```mermaid
---
title: "B6 · Template Method · payments/application/AbstractPaymentProcessor.ts"
---
classDiagram
  direction TB
  class AbstractPaymentProcessor {
    <<abstract>>
    +process(payment) Payment
    #validate(payment) void*
    #reference(payment) string*
    #authorize(payment) Payment
    #capture(payment) Payment
    #record(payment) Payment
    -recordFailure(current, error) void
  }
  class StripePaymentProcessor {
    #validate(payment) void
    #reference(payment) string
  }
  class PayPalPaymentProcessor {
    #validate(payment) void
    #reference(payment) string
  }
  class CashOnDeliveryPaymentProcessor {
    #validate(payment) void
    #reference(payment) string
  }
  class PaymentGateway {
    <<interface>>
    +authorize(request) Authorization
    +capture(request) Capture
  }
  class PaymentRepository {
    <<interface>>
    +update(payment, expectedStatus) void
  }
  class PaymentProviders {
    +forMethod(method) ProviderServices
  }
  class PayOrder {
    +execute(principal, orderId) Payment
  }

  AbstractPaymentProcessor <|-- StripePaymentProcessor
  AbstractPaymentProcessor <|-- PayPalPaymentProcessor
  AbstractPaymentProcessor <|-- CashOnDeliveryPaymentProcessor
  AbstractPaymentProcessor --> PaymentGateway : authorize / capture
  AbstractPaymentProcessor --> PaymentRepository : record
  PaymentProviders ..> AbstractPaymentProcessor : creează câte un procesor per furnizor
  PayOrder --> PaymentProviders
  PayOrder ..> AbstractPaymentProcessor : process(payment)
```
