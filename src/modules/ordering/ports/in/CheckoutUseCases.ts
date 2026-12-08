import type { Principal } from '../../../../shared';
import type { Order } from '../../domain/Order';
import type { PaymentReceipt } from '../out/OrderPayments';
import type { PlaceOrderInput } from './OrderUseCases';

/** Optiunile checkout-ului: adresa si metodele alese; metoda de plata alege si furnizorul. */
export type CheckoutOptions = PlaceOrderInput;

export type CheckoutStepName = 'ORDER_PLACED' | 'PAYMENT';

/** Rezultatul unui pas: `SUCCEEDED` sau `FAILED` (cu codul si mesajul erorii de domeniu). */
export interface CheckoutStep {
  readonly step: CheckoutStepName;
  readonly status: 'SUCCEEDED' | 'FAILED';
  readonly code?: string;
  readonly message?: string;
}

export interface CheckoutFailure {
  readonly code: string;
  readonly message: string;
}

/**
 * - `PAID`: comanda a fost creata si platita (`order.status` = PAID);
 * - `PAYMENT_FAILED`: comanda a fost creata, dar plata nu s-a facut; comanda ramane NEW (stocul ramane rezervat),
 *   iar clientul o poate plati din nou prin `POST /orders/:id/payment`.
 * Daca nici comanda nu a putut fi creata (stoc, adresa, anti-frauda...), `checkout` arunca eroarea si nu se
 * modifica nimic.
 */
export interface CheckoutResult {
  readonly outcome: 'PAID' | 'PAYMENT_FAILED';
  readonly order: Order;
  readonly steps: readonly CheckoutStep[];
  /** Plata reusita; `null` daca plata a esuat. */
  readonly payment: PaymentReceipt | null;
  readonly failure: CheckoutFailure | null;
}

/** Port de intrare: checkout-ul complet, o singura operatie peste tot subsistemul comenzii si al platii. */
export interface CheckoutUseCase {
  checkout(principal: Principal, options: CheckoutOptions): Promise<CheckoutResult>;
}
