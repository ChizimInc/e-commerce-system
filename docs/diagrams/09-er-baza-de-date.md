# 7. Diagrama ER: schema bazei de date (PostgreSQL)

Schema este citită din [`prisma/schema.prisma`](../../prisma/schema.prisma) (15 tabele, numele tabelelor și ale coloanelor sunt cele din `@@map` / `@map`). Banii se stochează în **cenți (`int`)** plus moneda (`Currency`: `RON`, `EUR`, `USD`), niciodată `float`. Diagrama e împărțită în două ca să rămână lizibilă: (7.1) utilizatori, catalog și coș; (7.2) comenzi, plăți, livrări, notificări și audit.

Convenții:

- linie continuă = cheie străină reală în baza de date; linie punctată = **referință logică fără FK** (alese deliberat: comanda, notificarea și auditul trebuie să rămână întregi chiar dacă produsul, comanda sau utilizatorul dispar);
- `PK` = cheie primară, `FK` = cheie străină, `UK` = unică;
- tipurile cu nume mari (`Role`, `OrderStatus`, ...) sunt enum-uri PostgreSQL definite în schema Prisma.

## 7.1 Utilizatori, catalog și coș

```mermaid
---
title: "ER 7.1 · utilizatori, catalog și coș"
---
erDiagram
  users {
    uuid id PK
    string email UK
    string password_hash
    Role role "CUSTOMER sau ADMIN"
    timestamp created_at
  }
  categories {
    uuid id PK
    string name
    uuid parent_id FK "arbore, self-reference"
    timestamp created_at
  }
  products {
    uuid id PK
    string name
    string description
    int price_amount "în cenți"
    Currency currency
    int stock
    boolean active "false = ascuns din catalog"
    uuid category_id FK
    timestamp created_at
    timestamp updated_at
  }
  bundles {
    uuid id PK
    string name
    string description
    int discount_percent
    timestamp created_at
    timestamp updated_at
  }
  bundle_items {
    uuid bundle_id PK, FK
    uuid product_id PK, FK
    int quantity
  }
  carts {
    uuid id PK
    uuid user_id FK, UK "un singur coș per utilizator"
    timestamp created_at
    timestamp updated_at
  }
  cart_items {
    uuid cart_id PK, FK
    uuid item_id PK "produs sau pachet, fără FK"
    int quantity
    int position "ordinea adăugării"
  }

  categories |o--o{ categories : "parent_id, Restrict"
  categories |o--o{ products : "category_id, Restrict"
  bundles ||--o{ bundle_items : "bundle_id, Cascade"
  products ||--o{ bundle_items : "product_id, Restrict"
  users ||--o| carts : "user_id, Cascade"
  carts ||--o{ cart_items : "cart_id, Cascade"
  cart_items }o..o| products : "item_id, fără FK"
  cart_items }o..o| bundles : "item_id, fără FK"
```

Note: ștergerea unei categorii cu copii sau produse este blocată (`Restrict`). Prețul unui pachet nu se stochează: se calculează din componente (`bundle_items`) și `discount_percent`.

## 7.2 Comenzi, plăți, livrări, notificări și audit

```mermaid
---
title: "ER 7.2 · comenzi, plăți, livrări, notificări și audit"
---
erDiagram
  users {
    uuid id PK
    string email UK
    Role role
  }
  orders {
    uuid id PK
    uuid customer_id FK
    OrderStatus status "NEW, PAID, SHIPPED, DELIVERED, CANCELLED, REFUNDED"
    int subtotal_amount "în cenți"
    int discount_amount
    int shipping_amount
    int vat_amount
    int total_amount "subtotal - discount + shipping + vat"
    Currency currency
    DeliveryMethod delivery_method "STANDARD, EXPRESS, STORE_PICKUP"
    PaymentMethod payment_method "CARD, PAYPAL, CASH_ON_DELIVERY"
    string shipping_recipient
    string shipping_street
    string shipping_city
    string shipping_postal_code
    string shipping_country
    timestamp paid_at "rămâne setat și după anulare"
    timestamp created_at
    timestamp updated_at
  }
  order_items {
    uuid order_id PK, FK
    uuid item_id PK "produs sau pachet, fără FK"
    string name "copiat la momentul comenzii"
    int unit_price_amount "copiat, în cenți"
    int quantity
    int position
  }
  order_stock_restorations {
    uuid order_id PK, FK "repunere idempotentă a stocului"
    timestamp restored_at
  }
  payments {
    uuid id PK
    uuid order_id FK, UK "o singură plată per comandă"
    PaymentProvider provider "STRIPE, PAYPAL, COD"
    PaymentStatus status
    int amount "în cenți"
    Currency currency
    string external_id "unic per furnizor"
    string refund_external_id
    string failure_reason
    string idempotency_key UK "pay:orderId"
    timestamp created_at
    timestamp updated_at
  }
  shipments {
    uuid id PK
    uuid order_id FK, UK "o singură livrare per comandă"
    ShipmentCourier courier "FAST_COURIER, POST_OFFICE, STORE_PICKUP"
    ShipmentStatus status
    int cost_amount "în cenți"
    Currency currency
    string external_id "unic per curier"
    string tracking_number
    string failure_reason
    timestamp created_at
    timestamp updated_at
  }
  notification_preferences {
    uuid user_id PK, FK
    NotificationChannelType_array channels "EMAIL, SMS, PUSH"
    timestamp updated_at
  }
  notifications_log {
    uuid id PK
    int seq UK "ordinea inserării"
    uuid user_id FK "destinatarul"
    NotificationChannelType channel
    NotificationKind kind "ORDER_STATUS sau PROMO"
    uuid order_id "fără FK"
    string subject
    string body
    timestamp created_at
  }
  command_history {
    uuid id PK
    int seq UK "ordinea executării"
    uuid actor_id "ADMIN-ul, fără FK"
    AdminCommandType type
    json params
    boolean reversible
    AdminCommandStatus status "PENDING, SUCCEEDED, FAILED"
    json result
    json undo_state
    string error_code
    string error_message
    timestamp executed_at
    timestamp finished_at
    timestamp undone_at
    uuid undone_by "fără FK"
    json undo_result
  }

  users ||--o{ orders : "customer_id, Restrict"
  orders ||--o{ order_items : "order_id, Cascade"
  orders ||--o| order_stock_restorations : "order_id, Cascade"
  orders ||--o| payments : "order_id, Restrict"
  orders ||--o| shipments : "order_id, Restrict"
  users ||--o| notification_preferences : "user_id, Cascade"
  users ||--o{ notifications_log : "user_id, Cascade"
  notifications_log }o..o| orders : "order_id, fără FK"
  command_history }o..o| users : "actor_id și undone_by, fără FK"
```

Note:

- `payments` și `shipments` au `UNIQUE (order_id)`: o comandă are cel mult o plată și o livrare, deci două cereri simultane nu pot plăti sau expedia aceeași comandă de două ori; au și `UNIQUE (provider, external_id)`, respectiv `UNIQUE (courier, external_id)`. Nu se șterg odată cu comanda (`Restrict`): sunt înregistrări financiare și logistice.
- `order_items.item_id` nu are FK către `products` / `bundles` (produsul poate fi șters ulterior, iar comanda rămâne întreagă); numele și prețul sunt copiate în linie.
- `notifications_log` este și outbox-ul canalelor simulate, și istoricul notificărilor clientului.
- `command_history` este jurnalul auditabil al comenzilor de administrare (Command): se scrie `PENDING` înainte de efect și se închide după.
