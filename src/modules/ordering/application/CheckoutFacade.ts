import { DomainError, type Logger, type Principal } from '../../../shared';
import type { Order } from '../domain/Order';
import type {
  CheckoutFailure,
  CheckoutOptions,
  CheckoutResult,
  CheckoutStep,
  CheckoutUseCase,
} from '../ports/in/CheckoutUseCases';
import type { OrderUseCases } from '../ports/in/OrderUseCases';
import type { OrderPayments } from '../ports/out/OrderPayments';

// Pattern: Facade (Structural) – interfata unica peste subsistemul checkout-ului: cos → validare → pret → plasare atomica → plata (evenimentele pornesc notificarile prin Observer)
/**
 * Orchestreaza checkout-ul fara logica noua de business: fiecare pas este un serviciu existent.
 *
 *  1. `OrderUseCases.placeOrder`: citeste cosul, ruleaza lantul de validare (Chain of Responsibility), calculeaza
 *     pretul (Decorator: reducere, livrare, TVA) si plaseaza comanda atomic (stoc + comanda + cos); emite `OrderPlaced`;
 *  2. `OrderPayments.pay`: plateste prin furnizorul ales de metoda de plata (Abstract Factory), trece comanda in PAID
 *     si emite `OrderPaid`. Notificarile pornesc singure, ca abonati ai acestor evenimente (Observer).
 *
 * Daca pasul 1 esueaza, eroarea se propaga neschimbata (nu s-a creat nimic). Daca pasul 2 esueaza, comanda ramane NEW,
 * iar rezultatul spune clar ce s-a intamplat pe fiecare pas.
 */
export class CheckoutFacade implements CheckoutUseCase {
  constructor(
    private readonly orders: OrderUseCases,
    private readonly payments: OrderPayments,
    private readonly logger: Logger,
  ) {}

  async checkout(principal: Principal, options: CheckoutOptions): Promise<CheckoutResult> {
    const placed = await this.orders.placeOrder(principal, options);
    const placedStep: CheckoutStep = { step: 'ORDER_PLACED', status: 'SUCCEEDED' };

    try {
      const payment = await this.payments.pay(principal, placed.id);
      return {
        outcome: 'PAID',
        order: await this.refreshed(principal, placed),
        steps: [placedStep, { step: 'PAYMENT', status: 'SUCCEEDED' }],
        payment,
        failure: null,
      };
    } catch (error) {
      const failure = describe(error);
      this.logger.warn('Checkout: comanda creata, plata nu s-a facut', {
        orderId: placed.id,
        code: failure.code,
      });
      return {
        outcome: 'PAYMENT_FAILED',
        order: await this.refreshed(principal, placed),
        steps: [placedStep, { step: 'PAYMENT', status: 'FAILED', ...failure }],
        payment: null,
        failure,
      };
    }
  }

  /**
   * Comanda in starea de dupa plata. Daca citirea esueaza, raspundem cu comanda de la plasare (posibil invechita) in loc
   * sa ascundem clientului o comanda deja creata (si poate platita).
   */
  private async refreshed(principal: Principal, placed: Order): Promise<Order> {
    try {
      return await this.orders.getOrder(principal, placed.id);
    } catch (error) {
      this.logger.error('Checkout: starea comenzii nu a putut fi recitita', {
        orderId: placed.id,
        error,
      });
      return placed;
    }
  }
}

/** Erorile de domeniu (card refuzat, furnizor cazut) pastreaza codul; orice altceva e raportat generic, fara detalii interne. */
function describe(error: unknown): CheckoutFailure {
  if (error instanceof DomainError) return { code: error.code, message: error.message };
  return { code: 'PAYMENT_ERROR', message: 'Plata nu a putut fi procesata' };
}
