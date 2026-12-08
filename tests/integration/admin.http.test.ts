import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { openApiDocument } from '../../src/infrastructure/http/openapi';
import {
  commandHistoryResponseSchema,
  commandRecordResponseSchema,
} from '../../src/modules/admin/adapters/http/admin.schemas';
import { bearer, buildTestApp, type TestApp } from '../helpers/app';
import { ADDRESS_PROPS } from '../helpers/order-fixtures';

describe('/admin/commands (Command): comenzi de administrare cu istoric si undo', () => {
  let ctx: TestApp;
  let admin: string;
  let ana: string;
  let productId: string;

  const as = (token: string) => ({
    get: (url: string) =>
      request(ctx.app)
        .get(url)
        .set(...bearer(token)),
    post: (url: string) =>
      request(ctx.app)
        .post(url)
        .set(...bearer(token)),
  });
  const run = (body: object, token = admin) => as(token).post('/admin/commands').send(body);
  const productView = async () =>
    request(ctx.app).get(`/products/${productId}`) as unknown as Promise<{
      status: number;
      body: { price: { amount: number }; stock: number };
    }>;
  const historyOf = async () =>
    commandHistoryResponseSchema.parse((await as(admin).get('/admin/commands')).body);

  beforeEach(async () => {
    ctx = buildTestApp();
    admin = await ctx.adminToken();
    ana = await ctx.customerToken('ana@test.local');
    const created = await as(admin)
      .post('/products')
      .send({ name: 'Tastatura', price: { amount: 10_000, currency: 'RON' }, stock: 10 });
    productId = (created.body as { id: string }).id;
  });

  describe('autorizare', () => {
    it('fara token 401, ca CUSTOMER 403, pe toate rutele', async () => {
      const calls = (token?: string) => {
        const withAuth = (r: request.Test) => (token ? r.set(...bearer(token)) : r);
        return [
          withAuth(request(ctx.app).post('/admin/commands')).send({
            type: 'ADJUST_STOCK',
            productId,
            delta: 1,
          }),
          withAuth(request(ctx.app).get('/admin/commands')),
          withAuth(request(ctx.app).post('/admin/commands/undo-last')),
          withAuth(request(ctx.app).post(`/admin/commands/${productId}/undo`)),
        ];
      };
      for (const response of await Promise.all(calls())) expect(response.status).toBe(401);
      for (const response of await Promise.all(calls(ana))) expect(response.status).toBe(403);
      expect((await productView()).body.stock).toBe(10);
      expect((await historyOf()).total).toBe(0);
    });
  });

  describe('produse: executie, istoric, undo', () => {
    it('CHANGE_PRODUCT_PRICE schimba pretul din catalog si apare in istoric cu cine/ce/cand', async () => {
      const response = await run({ type: 'CHANGE_PRODUCT_PRICE', productId, amount: 7_500 });

      expect(response.status).toBe(201);
      const record = commandRecordResponseSchema.parse(response.body);
      expect(record).toMatchObject({
        type: 'CHANGE_PRODUCT_PRICE',
        params: { productId, amount: 7_500 },
        reversible: true,
        status: 'SUCCEEDED',
        result: { previousAmount: 10_000, amount: 7_500 },
        undone: false,
        error: null,
      });
      expect(record.actorId).toMatch(/[0-9a-f-]{36}/);
      expect((await productView()).body.price.amount).toBe(7_500);
      expect((await historyOf()).items.map((r) => r.id)).toEqual([record.id]);
    });

    it('undo readuce pretul si marcheaza comanda; a doua anulare e refuzata', async () => {
      const done = commandRecordResponseSchema.parse(
        (await run({ type: 'CHANGE_PRODUCT_PRICE', productId, amount: 7_500 })).body,
      );

      const undone = await as(admin).post(`/admin/commands/${done.id}/undo`);

      expect(undone.status).toBe(200);
      expect(commandRecordResponseSchema.parse(undone.body)).toMatchObject({
        id: done.id,
        undone: true,
        undoResult: { restoredAmount: 10_000 },
      });
      expect((await productView()).body.price.amount).toBe(10_000);
      const again = await as(admin).post(`/admin/commands/${done.id}/undo`);
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ error: { code: 'COMMAND_ALREADY_UNDONE' } });
    });

    it('undo e refuzat cu 409 UNDO_CONFLICT daca pretul s-a schimbat intre timp, iar comanda ramane anulabila', async () => {
      const first = commandRecordResponseSchema.parse(
        (await run({ type: 'CHANGE_PRODUCT_PRICE', productId, amount: 7_500 })).body,
      );
      await run({ type: 'CHANGE_PRODUCT_PRICE', productId, amount: 6_000 });

      const refused = await as(admin).post(`/admin/commands/${first.id}/undo`);

      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ error: { code: 'UNDO_CONFLICT' } });
      expect((await productView()).body.price.amount).toBe(6_000);
      const stored = (await historyOf()).items.find((r) => r.id === first.id);
      expect(stored?.undone).toBe(false);
    });

    it('ADJUST_STOCK + undo-last: anuleaza ultima comanda anulabila', async () => {
      await run({ type: 'CHANGE_PRODUCT_PRICE', productId, amount: 7_500 });
      await run({ type: 'ADJUST_STOCK', productId, delta: 15 });
      expect((await productView()).body.stock).toBe(25);

      const first = await as(admin).post('/admin/commands/undo-last');
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ type: 'ADJUST_STOCK', undone: true });
      expect((await productView()).body.stock).toBe(10);

      const second = await as(admin).post('/admin/commands/undo-last');
      expect(second.body).toMatchObject({ type: 'CHANGE_PRODUCT_PRICE', undone: true });
      expect((await productView()).body.price.amount).toBe(10_000);

      const none = await as(admin).post('/admin/commands/undo-last');
      expect(none.status).toBe(409);
      expect(none.body).toMatchObject({ error: { code: 'NOTHING_TO_UNDO' } });
    });

    it('ADJUST_STOCK care ar scoate stocul din interval da 409 si ramane FAILED in istoric', async () => {
      const response = await run({ type: 'ADJUST_STOCK', productId, delta: -11 });

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: { code: 'STOCK_OUT_OF_RANGE' } });
      expect((await productView()).body.stock).toBe(10);
      expect((await historyOf()).items[0]).toMatchObject({
        status: 'FAILED',
        error: { code: 'STOCK_OUT_OF_RANGE' },
      });
    });

    it('SET_PRODUCT_ACTIVE ascunde produsul din catalog si nu se poate pune in cos; undo il aduce inapoi', async () => {
      const done = commandRecordResponseSchema.parse(
        (await run({ type: 'SET_PRODUCT_ACTIVE', productId, active: false })).body,
      );

      expect((await productView()).status).toBe(404);
      const list = (await request(ctx.app).get('/products')).body as { items: { id: string }[] };
      expect(list.items.map((p) => p.id)).not.toContain(productId);
      const toCart = await as(ana).post('/cart/items').send({ itemId: productId, quantity: 1 });
      expect(toCart.status).toBeGreaterThanOrEqual(400);

      await as(admin).post(`/admin/commands/${done.id}/undo`);

      expect((await productView()).status).toBe(200);
      expect(
        (await as(ana).post('/cart/items').send({ itemId: productId, quantity: 1 })).status,
      ).toBe(200);
    });

    it('un produs inexistent da 404, dar incercarea ramane in istoric', async () => {
      const missing = '00000000-0000-4000-8000-0000000000ff';

      const response = await run({ type: 'CHANGE_PRODUCT_PRICE', productId: missing, amount: 100 });

      expect(response.status).toBe(404);
      expect((await historyOf()).items[0]).toMatchObject({
        status: 'FAILED',
        error: { code: 'NOT_FOUND' },
      });
    });
  });

  describe('comenzi: efecte externe, neanulabile', () => {
    const BODY = { address: ADDRESS_PROPS, deliveryMethod: 'STANDARD', paymentMethod: 'CARD' };

    const paidOrder = async (quantity = 2): Promise<string> => {
      await as(ana).post('/cart/items').send({ itemId: productId, quantity });
      const response = await as(ana).post('/checkout').send(BODY);
      expect(response.status).toBe(201);
      return (response.body as { order: { id: string } }).order.id;
    };

    it('CANCEL_ORDER pe o comanda platita: rambursare, repunere de stoc, REFUNDED; neanulabila (undo 409)', async () => {
      const orderId = await paidOrder(2);
      expect((await productView()).body.stock).toBe(8);

      const response = await run({ type: 'CANCEL_ORDER', orderId });

      expect(response.status).toBe(201);
      const record = commandRecordResponseSchema.parse(response.body);
      expect(record).toMatchObject({
        reversible: false,
        status: 'SUCCEEDED',
        result: { orderId, status: 'REFUNDED', refunded: true },
      });
      expect((await productView()).body.stock).toBe(10);
      const order = await as(ana).get(`/orders/${orderId}`);
      expect(order.body).toMatchObject({ status: 'REFUNDED' });

      const undo = await as(admin).post(`/admin/commands/${record.id}/undo`);
      expect(undo.status).toBe(409);
      expect(undo.body).toMatchObject({ error: { code: 'COMMAND_NOT_UNDOABLE' } });
      expect((await productView()).body.stock).toBe(10); // nimic nu s-a "desfacut"
      const noUndoable = await as(admin).post('/admin/commands/undo-last');
      expect(noUndoable.body).toMatchObject({ error: { code: 'NOTHING_TO_UNDO' } });
    });

    it('CHANGE_ORDER_STATUS: DELIVERED merge doar dupa expediere; PAID/SHIPPED/REFUNDED sunt refuzate cu 422', async () => {
      const orderId = await paidOrder(1);

      for (const status of ['PAID', 'SHIPPED', 'REFUNDED', 'CANCELLED', 'NEW']) {
        const refused = await run({ type: 'CHANGE_ORDER_STATUS', orderId, status });
        expect(refused.status).toBe(422);
        expect(refused.body).toMatchObject({ error: { code: 'STATUS_CHANGE_NOT_ALLOWED' } });
      }
      // PAID -> DELIVERED nu e o tranzitie valida (trebuie expediata mai intai)
      const early = await run({ type: 'CHANGE_ORDER_STATUS', orderId, status: 'DELIVERED' });
      expect(early.status).toBe(422);
      expect(early.body).toMatchObject({ error: { code: 'INVALID_ORDER_TRANSITION' } });

      expect((await as(admin).post(`/orders/${orderId}/shipment`)).status).toBe(201);
      const delivered = await run({ type: 'CHANGE_ORDER_STATUS', orderId, status: 'DELIVERED' });
      expect(delivered.status).toBe(201);
      expect(delivered.body).toMatchObject({
        reversible: false,
        result: { orderId, status: 'DELIVERED' },
      });
      expect((await as(ana).get(`/orders/${orderId}`)).body).toMatchObject({
        status: 'DELIVERED',
      });
    });
  });

  describe('validare si documentatie', () => {
    it.each([
      ['tip necunoscut', { type: 'DROP_TABLE' }],
      ['pret negativ', { type: 'CHANGE_PRODUCT_PRICE', productId: '', amount: -1 }],
      ['ajustare 0', { type: 'ADJUST_STOCK', delta: 0 }],
      ['camp in plus', { type: 'CANCEL_ORDER', orderId: 'x', extra: true }],
    ])('%s da 400 si nu lasa nimic in istoric', async (_name, body) => {
      const response = await run(body);

      expect(response.status).toBe(400);
      expect((await historyOf()).total).toBe(0);
    });

    it('un id de comanda din istoric invalid da 400, unul necunoscut 404', async () => {
      expect((await as(admin).post('/admin/commands/nu-e-uuid/undo')).status).toBe(400);
      expect(
        (await as(admin).post('/admin/commands/00000000-0000-4000-8000-0000000000aa/undo')).status,
      ).toBe(404);
    });

    it('istoricul se pagineaza', async () => {
      for (const delta of [1, 2, 3]) await run({ type: 'ADJUST_STOCK', productId, delta });

      const page = commandHistoryResponseSchema.parse(
        (await as(admin).get('/admin/commands?limit=2&offset=1')).body,
      );

      expect(page).toMatchObject({ total: 3, limit: 2, offset: 1 });
      expect(page.items.map((r) => r.params['delta'])).toEqual([2, 1]);
    });

    it('OpenAPI documenteaza rutele admin', () => {
      const paths = Object.keys((openApiDocument as { paths: object }).paths);
      expect(paths).toEqual(
        expect.arrayContaining([
          '/admin/commands',
          '/admin/commands/undo-last',
          '/admin/commands/{id}/undo',
        ]),
      );
    });
  });
});
