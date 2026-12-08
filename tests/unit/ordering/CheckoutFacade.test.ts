import { beforeEach, describe, expect, it } from 'vitest';
import { BadGatewayError, ConflictError, Money } from '../../../src/shared';
import { CheckoutFacade } from '../../../src/modules/ordering/application/CheckoutFacade';
import type { OrderUseCases } from '../../../src/modules/ordering/ports/in/OrderUseCases';
import type {
  OrderPayments,
  PaymentReceipt,
} from '../../../src/modules/ordering/ports/out/OrderPayments';
import { makeProduct } from '../../helpers/catalog-fixtures';
import { uuid } from '../../helpers/ids';
import {
  PLACE_INPUT,
  buildOrderingHarness,
  customer,
  type OrderingHarness,
} from '../../helpers/ordering-harness';
import { silentLogger } from '../../helpers/silent-logger';

const KEYBOARD = uuid(1);

/**
 * Plata simulata: la succes muta comanda in PAID prin serviciul real al comenzii (ca in productie, unde `payments`
 * apeleaza `OrderSettlement`); la esec arunca eroarea data.
 */
class FakePayments implements OrderPayments {
  readonly calls: string[] = [];
  error: Error | null = null;

  constructor(private readonly h: OrderingHarness) {}

  async pay(_principal: unknown, orderId: string): Promise<PaymentReceipt> {
    this.calls.push(orderId);
    if (this.error) throw this.error;
    await this.h.service.markPaid(orderId);
    return {
      id: uuid(77),
      provider: 'STRIPE',
      status: 'CAPTURED',
      amount: Money.of(20_000, 'RON'),
    };
  }
}

describe('CheckoutFacade (Facade)', () => {
  let h: OrderingHarness;
  let payments: FakePayments;
  let facade: CheckoutFacade;
  const ana = customer(1);

  beforeEach(async () => {
    h = buildOrderingHarness();
    await h.products.save(
      makeProduct({ id: KEYBOARD, name: 'Tastatura', amount: 10_000, stock: 5 }),
    );
    payments = new FakePayments(h);
    facade = new CheckoutFacade(h.service, payments, silentLogger);
  });

  it('comanda + plata: intoarce comanda PAID, pasii reusiti si plata', async () => {
    await h.cart.addItem(ana.userId, KEYBOARD, 2);

    const result = await facade.checkout(ana, PLACE_INPUT);

    expect(result.outcome).toBe('PAID');
    expect(result.order.status).toBe('PAID');
    expect(result.order.paidAt).not.toBeNull();
    expect(result.steps).toEqual([
      { step: 'ORDER_PLACED', status: 'SUCCEEDED' },
      { step: 'PAYMENT', status: 'SUCCEEDED' },
    ]);
    expect(result.payment?.status).toBe('CAPTURED');
    expect(result.failure).toBeNull();
    expect(payments.calls).toEqual([result.order.id]);
    // efectele serviciilor existente: stoc scazut, cos golit, comanda salvata PAID
    expect(await h.stockOf(KEYBOARD)).toBe(3);
    expect((await h.cart.getCart(ana.userId)).itemCount).toBe(0);
    expect((await h.orders.findById(result.order.id))?.status).toBe('PAID');
  });

  it('evenimentele comenzii se emit prin Observer (OrderPlaced apoi OrderPaid), fara ca fatada sa publice ceva', async () => {
    await h.cart.addItem(ana.userId, KEYBOARD, 1);

    await facade.checkout(ana, PLACE_INPUT);

    expect(h.published.map((event) => event.type)).toEqual(['OrderPlaced', 'OrderPaid']);
  });

  it('plata esuata: comanda creata ramane NEW (stocul ramane rezervat), iar rezultatul spune motivul', async () => {
    payments.error = new ConflictError('Card refuzat', 'PAYMENT_DECLINED');
    await h.cart.addItem(ana.userId, KEYBOARD, 2);

    const result = await facade.checkout(ana, PLACE_INPUT);

    expect(result.outcome).toBe('PAYMENT_FAILED');
    expect(result.order.status).toBe('NEW');
    expect(result.payment).toBeNull();
    expect(result.failure).toEqual({ code: 'PAYMENT_DECLINED', message: 'Card refuzat' });
    expect(result.steps).toEqual([
      { step: 'ORDER_PLACED', status: 'SUCCEEDED' },
      { step: 'PAYMENT', status: 'FAILED', code: 'PAYMENT_DECLINED', message: 'Card refuzat' },
    ]);
    expect((await h.orders.findById(result.order.id))?.status).toBe('NEW');
    expect(await h.stockOf(KEYBOARD)).toBe(3);
    expect(h.published.map((event) => event.type)).toEqual(['OrderPlaced']);
  });

  it('o eroare neasteptata la plata nu scapa in afara: comanda exista deja, deci se raporteaza generic, fara detalii interne', async () => {
    payments.error = new Error('connection string postgres://secret');
    await h.cart.addItem(ana.userId, KEYBOARD, 1);

    const result = await facade.checkout(ana, PLACE_INPUT);

    expect(result.outcome).toBe('PAYMENT_FAILED');
    expect(result.failure).toEqual({
      code: 'PAYMENT_ERROR',
      message: 'Plata nu a putut fi procesata',
    });
    expect(JSON.stringify(result.steps)).not.toContain('secret');
  });

  it('erorile furnizorului pastreaza codul lor', async () => {
    payments.error = new BadGatewayError('Furnizor cazut', 'PAYMENT_PROVIDER_ERROR');
    await h.cart.addItem(ana.userId, KEYBOARD, 1);

    expect((await facade.checkout(ana, PLACE_INPUT)).failure?.code).toBe('PAYMENT_PROVIDER_ERROR');
  });

  it('comanda care nu se poate crea (stoc insuficient) propaga eroarea si nu apeleaza plata, nu schimba nimic', async () => {
    await h.cart.addItem(ana.userId, KEYBOARD, 5);
    await h.products.save(
      makeProduct({ id: KEYBOARD, name: 'Tastatura', amount: 10_000, stock: 2 }),
    );

    await expect(facade.checkout(ana, PLACE_INPUT)).rejects.toMatchObject({
      code: 'INSUFFICIENT_STOCK',
    });

    expect(payments.calls).toEqual([]);
    expect(await h.stockOf(KEYBOARD)).toBe(2);
    expect((await h.cart.getCart(ana.userId)).itemCount).toBe(5);
    expect(h.published).toEqual([]);
  });

  it('cos gol: eroare de domeniu, fara plata', async () => {
    await expect(facade.checkout(ana, PLACE_INPUT)).rejects.toMatchObject({
      code: 'INVALID_ORDER',
    });
    expect(payments.calls).toEqual([]);
  });

  it('daca recitirea comenzii esueaza dupa plata, raspunde totusi cu comanda de la plasare (nu ascunde o comanda creata)', async () => {
    await h.cart.addItem(ana.userId, KEYBOARD, 1);
    const flaky: OrderUseCases = {
      placeOrder: (principal, input) => h.service.placeOrder(principal, input),
      listMyOrders: (principal, query) => h.service.listMyOrders(principal, query),
      getOrder: () => Promise.reject(new Error('baza indisponibila')),
      changeStatus: (principal, id, status) => h.service.changeStatus(principal, id, status),
    };

    const result = await new CheckoutFacade(flaky, payments, silentLogger).checkout(
      ana,
      PLACE_INPUT,
    );

    expect(result.outcome).toBe('PAID');
    expect(result.order.status).toBe('NEW'); // instantaneul de la plasare
    expect(payments.calls).toHaveLength(1);
  });
});
