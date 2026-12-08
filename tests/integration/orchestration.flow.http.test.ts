import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { commandRecordResponseSchema } from '../../src/modules/admin/adapters/http/admin.schemas';
import { checkoutResponseSchema } from '../../src/modules/ordering/adapters/http/checkout.schemas';
import {
  orderResponseSchema,
  reorderResponseSchema,
} from '../../src/modules/ordering/adapters/http/orders.schemas';
import { MOCK_AMOUNTS } from '../../src/modules/payments/adapters/providers/mock-support';
import { shipmentResponseSchema } from '../../src/modules/shipping/adapters/http/shipping.schemas';
import { bearer, buildTestApp, type TestApp } from '../helpers/app';
import { ADDRESS_PROPS } from '../helpers/order-fixtures';

/**
 * Scenarii cap-coada ale Iteratiei 6, prin API-ul HTTP real (adaptoare in-memory, mock-uri de furnizori):
 * Facade (checkout), Observer (notificari, rambursare, repunere de stoc), Prototype (re-comanda) si Command (admin).
 */
describe('orchestrare cap-coada: checkout, plata, livrare, notificari, anulare, re-comanda, comenzi admin', () => {
  let ctx: TestApp;
  let admin: string;
  let ana: string;

  const BODY = { address: ADDRESS_PROPS, deliveryMethod: 'STANDARD', paymentMethod: 'CARD' };

  const as = (token: string) => ({
    get: (url: string) =>
      request(ctx.app)
        .get(url)
        .set(...bearer(token)),
    post: (url: string) =>
      request(ctx.app)
        .post(url)
        .set(...bearer(token)),
    patch: (url: string) =>
      request(ctx.app)
        .patch(url)
        .set(...bearer(token)),
  });

  const createProduct = async (name: string, amount: number, stock: number): Promise<string> => {
    const response = await as(admin)
      .post('/products')
      .send({ name, price: { amount, currency: 'RON' }, stock });
    expect(response.status).toBe(201);
    return (response.body as { id: string }).id;
  };
  const addToCart = async (itemId: string, quantity = 1) =>
    expect((await as(ana).post('/cart/items').send({ itemId, quantity })).status).toBe(200);
  const catalogOf = async (id: string) =>
    (await request(ctx.app).get(`/products/${id}`)) as unknown as {
      status: number;
      body: { stock: number; price: { amount: number } };
    };
  const orderOf = async (id: string) =>
    orderResponseSchema.parse((await as(ana).get(`/orders/${id}`)).body);
  const checkout = (token = ana) => as(token).post('/checkout').send(BODY);
  const command = (body: object) => as(admin).post('/admin/commands').send(body);
  const timeline = async (): Promise<string[]> =>
    ((await as(ana).get('/notifications')).body as { items: { subject: string }[] }).items
      .map((n) => n.subject)
      .reverse();

  beforeEach(async () => {
    ctx = buildTestApp();
    admin = await ctx.adminToken();
    ana = await ctx.customerToken('ana@test.local');
  });

  it('checkout -> plata -> expediere -> livrare: starile, coletul si notificarile, in ordine', async () => {
    const keyboard = await createProduct('Tastatura', 20_000, 10);
    await addToCart(keyboard, 2);

    // 1. Facade: o singura cerere creeaza comanda si o plateste
    const placed = checkoutResponseSchema.parse((await checkout()).body);
    expect(placed).toMatchObject({ outcome: 'PAID', order: { status: 'PAID' } });
    const orderId = placed.order.id;
    expect((await catalogOf(keyboard)).body.stock).toBe(8);

    // 2. expedierea prin curier (ADMIN) muta comanda in SHIPPED si creeaza coletul
    const shipped = await as(admin).post(`/orders/${orderId}/shipment`);
    expect(shipped.status).toBe(201);
    expect(shipmentResponseSchema.parse(shipped.body).trackingNumber).toMatch(/\S+/);
    expect((await orderOf(orderId)).status).toBe('SHIPPED');

    // 3. livrarea: singura schimbare directa de status permisa, inregistrata in istoricul admin
    const delivered = await as(admin)
      .patch(`/orders/${orderId}/status`)
      .send({ status: 'DELIVERED' });
    expect(delivered.status).toBe(200);
    expect((await orderOf(orderId)).status).toBe('DELIVERED');

    // 4. Observer: notificarile au pornit singure din evenimente, in ordinea ciclului de viata
    expect(await timeline()).toEqual([
      'Comanda a fost plasata',
      'Plata a fost confirmata',
      'Comanda a fost expediata',
      'Comanda a fost livrata',
    ]);
    const history = (await as(admin).get('/admin/commands')).body as {
      items: { type: string; status: string; params: { status?: string } }[];
    };
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({
      type: 'CHANGE_ORDER_STATUS',
      status: 'SUCCEEDED',
      params: { status: 'DELIVERED' },
    });
  });

  it('checkout cu plata esuata: comanda ramane NEW cu stocul rezervat, apoi ADMIN o anuleaza si stocul revine, fara rambursare', async () => {
    const keyboard = await createProduct('Tastatura', MOCK_AMOUNTS.DECLINE, 10);
    await addToCart(keyboard, 1); // refuzul mock depinde de suma totala: o singura bucata

    const response = await checkout();

    expect(response.status).toBe(402);
    const result = checkoutResponseSchema.parse(response.body);
    expect(result.failure?.code).toBe('PAYMENT_DECLINED');
    expect((await orderOf(result.order.id)).status).toBe('NEW');
    expect((await catalogOf(keyboard)).body.stock).toBe(9);

    const cancelled = await command({ type: 'CANCEL_ORDER', orderId: result.order.id });

    expect(cancelled.status).toBe(201);
    expect(commandRecordResponseSchema.parse(cancelled.body).result).toMatchObject({
      status: 'CANCELLED',
      refunded: false,
    });
    expect((await catalogOf(keyboard)).body.stock).toBe(10);
    expect(await timeline()).toEqual(['Comanda a fost plasata', 'Comanda a fost anulata']);
  });

  it('anulare cu rambursare si repunere de stoc: comanda REFUNDED, plata REFUNDED, stoc intreg, notificari complete', async () => {
    const keyboard = await createProduct('Tastatura', 20_000, 10);
    await addToCart(keyboard, 4);
    const orderId = checkoutResponseSchema.parse((await checkout()).body).order.id;
    expect((await catalogOf(keyboard)).body.stock).toBe(6);

    const cancelled = await command({ type: 'CANCEL_ORDER', orderId });

    expect(cancelled.status).toBe(201);
    const record = commandRecordResponseSchema.parse(cancelled.body);
    expect(record).toMatchObject({
      reversible: false,
      result: { orderId, status: 'REFUNDED', refunded: true },
    });
    expect((await orderOf(orderId)).status).toBe('REFUNDED');
    expect((await as(ana).get(`/orders/${orderId}/payment`)).body).toMatchObject({
      status: 'REFUNDED',
    });
    expect((await catalogOf(keyboard)).body.stock).toBe(10);
    expect(await timeline()).toEqual([
      'Comanda a fost plasata',
      'Plata a fost confirmata',
      'Comanda a fost anulata',
      'Banii au fost returnati',
    ]);

    // efectele externe nu se pot desface: undo refuza, nimic nu se schimba
    const undo = await as(admin).post(`/admin/commands/${record.id}/undo`);
    expect(undo.status).toBe(409);
    expect(undo.body).toMatchObject({ error: { code: 'COMMAND_NOT_UNDOABLE' } });
    expect((await orderOf(orderId)).status).toBe('REFUNDED');
    expect((await catalogOf(keyboard)).body.stock).toBe(10);
  });

  it('re-comanda cu un produs epuizat: il omite si raporteaza, iar cosul rezultat se plateste cu pretul curent', async () => {
    const keyboard = await createProduct('Tastatura', 10_000, 10);
    const mouse = await createProduct('Mouse', 2_500, 3);
    await addToCart(keyboard, 2);
    await addToCart(mouse, 3);
    const first = checkoutResponseSchema.parse((await checkout()).body);
    expect((await catalogOf(mouse)).body.stock).toBe(0); // epuizat chiar de comanda
    await command({ type: 'CHANGE_PRODUCT_PRICE', productId: keyboard, amount: 12_000 });

    const reorder = await as(ana).post(`/orders/${first.order.id}/reorder`).send({});

    expect(reorder.status).toBe(200);
    const report = reorderResponseSchema.parse(reorder.body);
    expect(report.cartCreated).toBe(true);
    const [keyboardLine, mouseLine] = report.lines;
    expect(keyboardLine).toMatchObject({
      availability: 'AVAILABLE',
      priceChanged: true,
      previousUnitPrice: { amount: 10_000 },
      currentUnitPrice: { amount: 12_000 },
    });
    expect(mouseLine).toMatchObject({ availability: 'UNAVAILABLE', reason: 'OUT_OF_STOCK' });

    // Prototype -> Facade: cosul clonat se comanda si se plateste cu pretul curent, nu cu cel vechi
    const second = checkoutResponseSchema.parse((await checkout()).body);
    expect(second.outcome).toBe('PAID');
    expect(second.order.id).not.toBe(first.order.id);
    expect(second.order.total).toEqual({ amount: 2 * 12_000, currency: 'RON' });
    expect((await orderOf(first.order.id)).total.amount).toBe(2 * 10_000 + 3 * 2_500); // comanda veche nu se schimba
    expect((await catalogOf(keyboard)).body.stock).toBe(6);
  });

  it('comanda admin cu undo: pretul nou se aplica noilor comenzi, undo il readuce, comenzile deja plasate isi pastreaza pretul', async () => {
    const keyboard = await createProduct('Tastatura', 10_000, 10);
    const priced = commandRecordResponseSchema.parse(
      (await command({ type: 'CHANGE_PRODUCT_PRICE', productId: keyboard, amount: 7_000 })).body,
    );
    expect((await catalogOf(keyboard)).body.price.amount).toBe(7_000);

    await addToCart(keyboard, 1);
    const order = checkoutResponseSchema.parse((await checkout()).body).order;
    expect(order.total.amount).toBe(7_000);

    const undone = await as(admin).post(`/admin/commands/${priced.id}/undo`);

    expect(undone.status).toBe(200);
    expect(commandRecordResponseSchema.parse(undone.body)).toMatchObject({
      undone: true,
      undoResult: { restoredAmount: 10_000 },
    });
    expect((await catalogOf(keyboard)).body.price.amount).toBe(10_000);
    expect((await orderOf(order.id)).total.amount).toBe(7_000);
    // istoricul pastreaza cine/ce/cand si faptul ca a fost anulata
    const [entry] = (
      (await as(admin).get('/admin/commands')).body as { items: { id: string; undone: boolean }[] }
    ).items;
    expect(entry).toMatchObject({ id: priced.id, undone: true });
  });
});
