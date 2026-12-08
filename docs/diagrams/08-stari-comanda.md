# 6. Diagrama de stări: ciclul de viață al comenzii

Tranzițiile sunt cele din clasele `domain/state/` (State pattern): fiecare stare concretă permite doar tranzițiile suprascrise în clasa ei, iar orice altă tranziție aruncă `INVALID_ORDER_TRANSITION` (HTTP 422). Etichetele au forma `acțiune() · cine o declanșează`.

Fișiere: [NewState.ts](../../src/modules/ordering/domain/state/NewState.ts), [PaidState.ts](../../src/modules/ordering/domain/state/PaidState.ts), [ShippedState.ts](../../src/modules/ordering/domain/state/ShippedState.ts), [DeliveredState.ts](../../src/modules/ordering/domain/state/DeliveredState.ts), [CancelledState.ts](../../src/modules/ordering/domain/state/CancelledState.ts), [RefundedState.ts](../../src/modules/ordering/domain/state/RefundedState.ts), [OrderState.ts](../../src/modules/ordering/domain/state/OrderState.ts)

```mermaid
---
title: "Ciclul de viață al comenzii · ordering/domain/state/"
---
stateDiagram-v2
  direction LR
  [*] --> NEW : OrderPlaced · plasare din coș
  NEW --> PAID : pay() · plata reușită
  NEW --> CANCELLED : cancel() · wasPaid = false
  PAID --> SHIPPED : ship() · expediere
  PAID --> CANCELLED : cancel() · wasPaid = true
  SHIPPED --> DELIVERED : deliver() · livrare
  CANCELLED --> REFUNDED : refund() · doar dacă wasPaid
  DELIVERED --> [*]
  REFUNDED --> [*]
  CANCELLED --> [*] : fără rambursare, dacă n-a fost plătită

  note right of CANCELLED
    CancelledState păstrează wasPaid.
    Fără plată nu există nimic de
    rambursat: refund() este refuzat.
  end note
```

## Tranzițiile permise

| Din | Acțiune | În | Cine o declanșează | Condiție |
| --- | --- | --- | --- | --- |
| *(nou)* | creare | `NEW` | `OrderService.placeOrder` (din `POST /orders` sau `POST /checkout`) | validarea și plasarea atomică au reușit |
| `NEW` | `pay()` | `PAID` | `PayOrder` → `OrderSettlement.markPaid` | plata a fost captată |
| `NEW` | `cancel()` | `CANCELLED` | ADMIN (`CANCEL_ORDER` sau `PATCH` cu `CANCELLED`) | `wasPaid = false` |
| `PAID` | `ship()` | `SHIPPED` | `ShipOrder` → `OrderFulfillment.markShipped` | curierul a preluat coletul |
| `PAID` | `cancel()` | `CANCELLED` | ADMIN | `wasPaid = true` (`paid_at` rămâne setat) |
| `SHIPPED` | `deliver()` | `DELIVERED` | ADMIN (`PATCH` cu `DELIVERED`, comanda `CHANGE_ORDER_STATUS`) | doar din `SHIPPED` |
| `CANCELLED` | `refund()` | `REFUNDED` | `RefundOnOrderCancelled` → `OrderSettlement.markRefunded` | doar dacă `wasPaid`, iar furnizorul a acceptat rambursarea |

Stări finale: `DELIVERED`, `REFUNDED` și `CANCELLED` fără plată (aceasta din urmă nu are nicio tranziție permisă). Orice altă combinație, de exemplu `NEW → SHIPPED`, `SHIPPED → CANCELLED` sau `CANCELLED → PAID`, este refuzată cu `INVALID_ORDER_TRANSITION`.

`PATCH /orders/:id/status` nu poate seta `PAID`, `SHIPPED`, `REFUNDED` sau `NEW` (422 `STATUS_CHANGE_NOT_ALLOWED`): acele stări se ating doar prin fluxurile care le produc efectul real (plată, expediere, rambursare).
