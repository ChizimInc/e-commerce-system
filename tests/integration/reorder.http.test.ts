import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { openApiDocument } from '../../src/infrastructure/http/openapi';
import { reorderResponseSchema } from '../../src/modules/ordering/adapters/http/orders.schemas';
import { bearer, buildTestApp, type TestApp } from '../helpers/app';
import { ADDRESS_PROPS } from '../helpers/order-fixtures';

describe('POST /orders/:id/reorder (Prototype): re-comanda', () => {
  let ctx: TestApp;
  let admin: string;
  let ana: string;
  let bob: string;
  let keyboard: string;
  let mouse: string;
  let orderId: string;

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

  beforeEach(async () => {
    ctx = buildTestApp();
    admin = await ctx.adminToken();
    ana = await ctx.customerToken('ana@test.local');
    bob = await ctx.customerToken('bob@test.local');
    keyboard = await createProduct('Tastatura', 10_000, 10);
    mouse = await createProduct('Mouse', 2_500, 10);
    await as(ana).post('/cart/items').send({ itemId: keyboard, quantity: 2 });
    await as(ana).post('/cart/items').send({ itemId: mouse, quantity: 3 });
    const placed = await as(ana)
      .post('/orders')
      .send({ address: ADDRESS_PROPS, deliveryMethod: 'STANDARD', paymentMethod: 'CARD' });
    expect(placed.status).toBe(201);
    orderId = (placed.body as { id: string }).id;
  });

  const cartOf = async () =>
    (await as(ana).get('/cart')).body as {
      items: { itemId: string; quantity: number; unitPrice: { amount: number } }[];
      total: { amount: number };
    };

  it('pune in cos liniile comenzii anterioare si raporteaza fiecare linie', async () => {
    const response = await as(ana).post(`/orders/${orderId}/reorder`).send();

    expect(response.status).toBe(200);
    const result = reorderResponseSchema.parse(response.body);
    expect(result).toMatchObject({
      sourceOrderId: orderId,
      cartCreated: true,
      cart: { itemCount: 5, total: { amount: 2 * 10_000 + 3 * 2_500 } },
    });
    expect(result.lines.map((l) => [l.name, l.availability, l.priceChanged])).toEqual([
      ['Tastatura', 'AVAILABLE', false],
      ['Mouse', 'AVAILABLE', false],
    ]);
    expect((await cartOf()).items.map((i) => [i.itemId, i.quantity])).toEqual([
      [keyboard, 2],
      [mouse, 3],
    ]);
  });

  it('foloseste preturile si stocul CURENTE: pret schimbat raportat, produs epuizat omis', async () => {
    await as(admin)
      .patch(`/products/${keyboard}`)
      .send({ price: { amount: 15_000, currency: 'RON' } });
    await as(admin).patch(`/products/${mouse}`).send({ stock: 0 });

    const response = await as(ana).post(`/orders/${orderId}/reorder`).send({});

    expect(response.status).toBe(200);
    const result = reorderResponseSchema.parse(response.body);
    const [keyboardLine, mouseLine] = result.lines;
    expect(keyboardLine).toMatchObject({
      availability: 'AVAILABLE',
      priceChanged: true,
      previousUnitPrice: { amount: 10_000 },
      currentUnitPrice: { amount: 15_000 },
    });
    expect(mouseLine).toMatchObject({
      availability: 'UNAVAILABLE',
      reason: 'OUT_OF_STOCK',
      addedQuantity: 0,
    });
    const cart = await cartOf();
    expect(cart.items.map((i) => i.itemId)).toEqual([keyboard]);
    expect(cart.total.amount).toBe(2 * 15_000);
  });

  it('un cos curent nenul: 409 CART_NOT_EMPTY; cu replaceCart: true il inlocuieste', async () => {
    await as(ana).post('/cart/items').send({ itemId: mouse, quantity: 1 });

    const refused = await as(ana).post(`/orders/${orderId}/reorder`).send();
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: { code: 'CART_NOT_EMPTY' } });
    expect((await cartOf()).items).toHaveLength(1);

    const replaced = await as(ana).post(`/orders/${orderId}/reorder`).send({ replaceCart: true });
    expect(replaced.status).toBe(200);
    expect((await cartOf()).items.map((i) => i.itemId)).toEqual([keyboard, mouse]);
  });

  it('comanda altcuiva: 404; fara token: 401; id invalid: 400; corp cu camp necunoscut: 400', async () => {
    expect((await as(bob).post(`/orders/${orderId}/reorder`).send()).status).toBe(404);
    expect((await as(admin).post(`/orders/${orderId}/reorder`).send()).status).toBe(404);
    expect((await request(ctx.app).post(`/orders/${orderId}/reorder`).send()).status).toBe(401);
    expect((await as(ana).post('/orders/nu-e-uuid/reorder').send()).status).toBe(400);
    expect((await as(ana).post(`/orders/${orderId}/reorder`).send({ x: 1 })).status).toBe(400);
  });

  it('re-comanda nu plaseaza nicio comanda si nu atinge stocul (doar checkout-ul o face)', async () => {
    await as(ana).post(`/orders/${orderId}/reorder`).send();

    expect(((await as(ana).get('/orders')).body as { total: number }).total).toBe(1);
    expect(
      ((await request(ctx.app).get(`/products/${keyboard}`)).body as { stock: number }).stock,
    ).toBe(8);

    // si de aici merge pe fluxul normal
    const checkout = await as(ana)
      .post('/checkout')
      .send({ address: ADDRESS_PROPS, deliveryMethod: 'STANDARD', paymentMethod: 'CARD' });
    expect(checkout.status).toBe(201);
    expect(((await as(ana).get('/orders')).body as { total: number }).total).toBe(2);
  });

  it('documentatia OpenAPI descrie /orders/{id}/reorder', () => {
    const doc = openApiDocument as { paths: Record<string, unknown> };
    expect(Object.keys(doc.paths)).toContain('/orders/{id}/reorder');
  });
});
