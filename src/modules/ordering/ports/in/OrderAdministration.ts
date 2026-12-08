import type { Order } from '../../domain/Order';

/**
 * Port de intrare pentru operatiile de administrare pe care le cere modulul `admin` (comenzi admin cu istoric).
 * Ca `OrderSettlement` si `OrderFulfillment`, nu e expus prin HTTP si nu verifica drepturile: autorizarea (doar ADMIN) e
 * a modulului `admin`. Contine DOAR tranzitiile fara efect direct asupra banilor sau a coletului: PAID, SHIPPED si
 * REFUNDED se fac exclusiv prin plata, expediere si rambursare (vezi `OrderSettlement` / `OrderFulfillment`).
 */
export interface OrderAdministration {
  /** Comanda, fara verificare de proprietar; `null` daca nu exista. */
  find(orderId: string): Promise<Order | null>;
  /**
   * NEW / PAID -> CANCELLED (emite `OrderCancelled`). Abonatii executa efectele: repun stocul, ramburseaza o comanda
   * platita (care trece apoi in REFUNDED) si anunta clientul.
   */
  cancel(orderId: string): Promise<Order>;
  /** SHIPPED -> DELIVERED (emite `OrderDelivered`, deci clientul e anuntat). */
  markDelivered(orderId: string): Promise<Order>;
}
