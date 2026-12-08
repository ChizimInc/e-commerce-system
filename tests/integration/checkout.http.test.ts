import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { openApiDocument } from '../../src/infrastructure/http/openapi';
import { checkoutResponseSchema } from '../../src/modules/ordering/adapters/http/checkout.schemas';
import { orderResponseSchema } from '../../src/modules/ordering/adapters/http/orders.schemas';
import { MOCK_AMOUNTS } from '../../src/modules/payments/adapters/providers/mock-support';
import { bearer, buildTestApp, type TestApp } from '../helpers/app';
import { ADDRESS_PROPS } from '../helpers/order-fixtures';

describe('POST /checkout (Facade): comanda + plata intr-o singura cerere', () => {
  let ctx: TestApp;
  let admin: string;
  let ana: string;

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
  const BODY = { address: ADDRESS_PROPS, deliveryMethod: 'STANDARD', paymentMethod: 'CARD' };

  beforeEach(async () => {
    ctx = buildTestApp();
    admin = await ctx.adminToken();
    ana = await ctx.customerToken('ana@test.local');
  });

  const createProduct = async (amount: number, stock = 20): Promise<string> => {
    const response = await as(admin)
      .post('/products')
      .send({ name: `Produs ${amount}`, price: { amount, currency: 'RON' }, stock });
    expect(response.status).toBe(201);
    return (response.body as { id: string }).id;
  };
  const addToCart = async (productId: string, quantity = 1) =>
    expect((await as(ana).post('/cart/items').send({ itemId: productId, quantity })).status).toBe(
      200,
    );
  const stockOf = async (id: string) =>
    ((await request(ctx.app).get(`/products/${id}`)).body as { stock: number }).stock;
  const timeline = async () =>
    ((await as(ana).get('/notifications')).body as { items: { subject: string }[] }).items
      .map((n) => n.subject)
      .reverse();

  it('succes: 201, comanda PAID, pasii reusiti, plata CAPTURED; stoc scazut, cos gol, notificarile pornesc singure', async () => {
    const productId = await createProduct(20_000);
    await addToCart(productId, 2);

    const response = await as(ana).post('/checkout').send(BODY);

    expect(response.status).toBe(201);
    const result = checkoutResponseSchema.parse(response.body);
    expect(result.outcome).toBe('PAID');
    expect(result.order).toMatchObject({ status: 'PAID', total: { amount: 40_000 } });
    expect(result.order.paidAt).not.toBeNull();
    expect(result.steps).toEqual([
      { step: 'ORDER_PLACED', status: 'SUCCEEDED' },
      { step: 'PAYMENT', status: 'SUCCEEDED' },
    ]);
    expect(result.payment).toMatchObject({ provider: 'STRIPE', status: 'CAPTURED' });
    expect(result.failure).toBeNull();

    expect(await stockOf(productId)).toBe(18);
    expect(((await as(ana).get('/cart')).body as { itemCount: number }).itemCount).toBe(0);
    expect(
      orderResponseSchema.parse((await as(ana).get(`/orders/${result.order.id}`)).body).status,
    ).toBe('PAID');
    // Observer: notificarile nu sunt apelate de fatada, ci pornesc din evenimente
    expect(await timeline()).toEqual(['Comanda a fost plasata', 'Plata a fost confirmata']);
  });

  it('metoda de plata alege furnizorul (PAYPAL)', async () => {
    await addToCart(await createProduct(5_000));

    const response = await as(ana)
      .post('/checkout')
      .send({ ...BODY, paymentMethod: 'PAYPAL' });

    expect(response.status).toBe(201);
    expect(checkoutResponseSchema.parse(response.body).payment?.provider).toBe('PAYPAL');
  });

  it('plata refuzata: 402, comanda creata ramane NEW, pasul PAYMENT e FAILED cu motivul; stocul ramane rezervat', async () => {
    const productId = await createProduct(MOCK_AMOUNTS.DECLINE);
    await addToCart(productId);

    const response = await as(ana).post('/checkout').send(BODY);

    expect(response.status).toBe(402);
    const result = checkoutResponseSchema.parse(response.body);
    expect(result.outcome).toBe('PAYMENT_FAILED');
    expect(result.order.status).toBe('NEW');
    expect(result.payment).toBeNull();
    expect(result.failure?.code).toBe('PAYMENT_DECLINED');
    expect(result.steps.map((step) => [step.step, step.status, step.code])).toEqual([
      ['ORDER_PLACED', 'SUCCEEDED', undefined],
      ['PAYMENT', 'FAILED', 'PAYMENT_DECLINED'],
    ]);
    // comanda exista si e citibila; plata a ramas inregistrata ca DECLINED; stocul e rezervat, cosul consumat
    expect((await as(ana).get(`/orders/${result.order.id}`)).body).toMatchObject({ status: 'NEW' });
    expect((await as(ana).get(`/orders/${result.order.id}/payment`)).body).toMatchObject({
      status: 'DECLINED',
    });
    expect(await stockOf(productId)).toBe(19);
    expect(await timeline()).toEqual(['Comanda a fost plasata']);
  });

  it('eroare de furnizor la plata: tot 402, cu codul furnizorului', async () => {
    await addToCart(await createProduct(MOCK_AMOUNTS.PROVIDER_ERROR));

    const response = await as(ana).post('/checkout').send(BODY);

    expect(response.status).toBe(402);
    expect(checkoutResponseSchema.parse(response.body).failure?.code).toBe(
      'PAYMENT_PROVIDER_ERROR',
    );
  });

  it('stoc insuficient: 409 cu formatul obisnuit, nu se creeaza comanda si nu se atinge nimic', async () => {
    const productId = await createProduct(10_000, 3);
    await addToCart(productId, 3);
    await as(admin).patch(`/products/${productId}`).send({ stock: 1 });

    const response = await as(ana).post('/checkout').send(BODY);

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ error: { code: 'INSUFFICIENT_STOCK' } });
    expect(((await as(ana).get('/orders')).body as { total: number }).total).toBe(0);
    expect(await stockOf(productId)).toBe(1);
    expect(((await as(ana).get('/cart')).body as { itemCount: number }).itemCount).toBe(3);
  });

  it('adresa din afara tarilor livrabile: 422, nimic nu se schimba', async () => {
    await addToCart(await createProduct(10_000));

    const response = await as(ana)
      .post('/checkout')
      .send({ ...BODY, address: { ...ADDRESS_PROPS, country: 'FR' } });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ error: { code: 'UNSUPPORTED_COUNTRY' } });
    expect(((await as(ana).get('/orders')).body as { total: number }).total).toBe(0);
  });

  it('cos gol: 422', async () => {
    const response = await as(ana).post('/checkout').send(BODY);
    expect(response.status).toBe(422);
  });

  it('a doua cerere identica dupa un checkout reusit gaseste cosul gol (nu comanda de doua ori)', async () => {
    await addToCart(await createProduct(10_000));
    expect((await as(ana).post('/checkout').send(BODY)).status).toBe(201);

    expect((await as(ana).post('/checkout').send(BODY)).status).toBe(422);
    expect(((await as(ana).get('/orders')).body as { total: number }).total).toBe(1);
  });

  it('corp invalid: 400; camp necunoscut: 400; fara token: 401', async () => {
    expect((await as(ana).post('/checkout').send({})).status).toBe(400);
    expect(
      (
        await as(ana)
          .post('/checkout')
          .send({ ...BODY, userId: 'x' })
      ).status,
    ).toBe(400);
    expect((await request(ctx.app).post('/checkout').send(BODY)).status).toBe(401);
  });

  it('documentatia OpenAPI descrie /checkout cu 201 si 402', () => {
    const doc = openApiDocument as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    expect(Object.keys(doc.paths['/checkout']?.['post']?.responses ?? {})).toEqual(
      expect.arrayContaining(['201', '402', '409', '401']),
    );
  });
});
