import { beforeEach, describe, expect, it } from 'vitest';
import { Money } from '../../../src/shared';
import { InMemoryCategoryRepository } from '../../../src/modules/catalog/adapters/persistence/InMemoryCategoryRepository';
import { CatalogQueryService } from '../../../src/modules/catalog/application/CatalogQueryService';
import { CartServiceReorderCart } from '../../../src/modules/ordering/adapters/cart/CartServiceReorderCart';
import { CatalogOrderLookup } from '../../../src/modules/ordering/adapters/catalog/CatalogOrderLookup';
import { ReorderOrder } from '../../../src/modules/ordering/application/ReorderOrder';
import type { Order } from '../../../src/modules/ordering/domain/Order';
import { makeProduct } from '../../helpers/catalog-fixtures';
import { SequentialIdGenerator, uuid } from '../../helpers/ids';
import {
  PLACE_INPUT,
  admin,
  buildOrderingHarness,
  customer,
  type OrderingHarness,
} from '../../helpers/ordering-harness';
import { silentLogger } from '../../helpers/silent-logger';

const KEYBOARD = uuid(1);
const MOUSE = uuid(2);
const MONITOR = uuid(3);

describe('ReorderOrder (Prototype: re-comanda)', () => {
  let h: OrderingHarness;
  let reorder: ReorderOrder;
  let previous: Order;
  const ana = customer(1);
  const bob = customer(2);
  const noOverwrite = { overwrite: false };

  const cartIds = async () => (await h.cart.getCart(ana.userId)).lines.map((l) => l.itemId);

  beforeEach(async () => {
    h = buildOrderingHarness();
    await h.products.save(
      makeProduct({ id: KEYBOARD, name: 'Tastatura', amount: 10_000, stock: 10 }),
    );
    await h.products.save(makeProduct({ id: MOUSE, name: 'Mouse', amount: 2_500, stock: 10 }));
    await h.products.save(makeProduct({ id: MONITOR, name: 'Monitor', amount: 90_000, stock: 10 }));
    const catalog = new CatalogQueryService(
      h.products,
      new InMemoryCategoryRepository(),
      h.bundles,
    );
    reorder = new ReorderOrder(
      h.orders,
      new CatalogOrderLookup(catalog),
      new CartServiceReorderCart(h.cart),
      new SequentialIdGenerator(8000),
      silentLogger,
    );
    await h.cart.addItem(ana.userId, KEYBOARD, 2);
    await h.cart.addItem(ana.userId, MOUSE, 3);
    previous = await h.service.placeOrder(ana, PLACE_INPUT);
  });

  it('creeaza un cos nou cu liniile comenzii vechi, fara sa plaseze nicio comanda', async () => {
    const result = await reorder.reorder(ana, previous.id, noOverwrite);

    expect(result.cartCreated).toBe(true);
    expect(
      result.lines.map((l) => [l.itemId, l.availability, l.addedQuantity, l.priceChanged]),
    ).toEqual([
      [KEYBOARD, 'AVAILABLE', 2, false],
      [MOUSE, 'AVAILABLE', 3, false],
    ]);
    const cart = await h.cart.getCart(ana.userId);
    expect(cart.lines.map((l) => [l.itemId, l.quantity])).toEqual([
      [KEYBOARD, 2],
      [MOUSE, 3],
    ]);
    expect(result.cart?.total.amount).toBe(2 * 10_000 + 3 * 2_500);
    // nu s-a plasat nimic: stocul ramane cel de dupa comanda veche, iar comanda veche e neatinsa
    expect(await h.stockOf(KEYBOARD)).toBe(8);
    expect((await h.orders.findById(previous.id))?.status).toBe('NEW');
    expect((await h.service.listMyOrders(ana, { limit: 10, offset: 0 })).total).toBe(1);
  });

  it('foloseste pretul CURENT, nu cel din comanda veche, si raporteaza schimbarea', async () => {
    const keyboard = await h.products.findById(KEYBOARD);
    await h.products.save(keyboard!.withChanges({ price: Money.of(12_000, 'RON') }));

    const result = await reorder.reorder(ana, previous.id, noOverwrite);

    const line = result.lines.find((l) => l.itemId === KEYBOARD);
    expect(line?.priceChanged).toBe(true);
    expect(line?.previousUnitPrice.amount).toBe(10_000);
    expect(line?.currentUnitPrice?.amount).toBe(12_000);
    expect(result.lines.find((l) => l.itemId === MOUSE)?.priceChanged).toBe(false);
    expect((await h.cart.getCart(ana.userId)).total.amount).toBe(2 * 12_000 + 3 * 2_500);
    // comanda veche isi pastreaza pretul
    expect((await h.orders.findById(previous.id))?.items[0]?.unitPrice.amount).toBe(10_000);
  });

  it('produs epuizat: linia e UNAVAILABLE (OUT_OF_STOCK) si nu intra in cos; restul da', async () => {
    const mouse = await h.products.findById(MOUSE);
    await h.products.save(mouse!.withChanges({ stock: 0 }));

    const result = await reorder.reorder(ana, previous.id, noOverwrite);

    expect(result.lines.find((l) => l.itemId === MOUSE)).toMatchObject({
      availability: 'UNAVAILABLE',
      reason: 'OUT_OF_STOCK',
      addedQuantity: 0,
      requestedQuantity: 3,
    });
    expect(await cartIds()).toEqual([KEYBOARD]);
  });

  it('stoc partial: linia e REDUCED, cu cantitatea disponibila', async () => {
    const mouse = await h.products.findById(MOUSE);
    await h.products.save(mouse!.withChanges({ stock: 1 }));

    const result = await reorder.reorder(ana, previous.id, noOverwrite);

    expect(result.lines.find((l) => l.itemId === MOUSE)).toMatchObject({
      availability: 'REDUCED',
      requestedQuantity: 3,
      addedQuantity: 1,
    });
    const cart = await h.cart.getCart(ana.userId);
    expect(cart.lines.find((l) => l.itemId === MOUSE)?.quantity).toBe(1);
  });

  it('produs sters din catalog: UNAVAILABLE (NOT_FOUND), fara pret curent', async () => {
    await h.products.delete(MOUSE);

    const result = await reorder.reorder(ana, previous.id, noOverwrite);

    expect(result.lines.find((l) => l.itemId === MOUSE)).toMatchObject({
      availability: 'UNAVAILABLE',
      reason: 'NOT_FOUND',
      currentUnitPrice: null,
      priceChanged: false,
    });
    expect(result.cartCreated).toBe(true);
  });

  it('nicio linie disponibila: nu se creeaza cos si cosul existent ramane neatins, chiar cu overwrite', async () => {
    await h.products.delete(KEYBOARD);
    await h.products.delete(MOUSE);
    await h.cart.addItem(ana.userId, MONITOR, 1);

    const result = await reorder.reorder(ana, previous.id, { overwrite: true });

    expect(result).toMatchObject({ cartCreated: false, cart: null });
    expect(await cartIds()).toEqual([MONITOR]);
  });

  it('un cos curent nenul nu se suprascrie in tacere: CART_NOT_EMPTY, cosul ramane', async () => {
    await h.cart.addItem(ana.userId, MONITOR, 1);

    await expect(reorder.reorder(ana, previous.id, noOverwrite)).rejects.toMatchObject({
      code: 'CART_NOT_EMPTY',
    });
    expect(await cartIds()).toEqual([MONITOR]);
  });

  it('cu overwrite cosul curent se inlocuieste', async () => {
    await h.cart.addItem(ana.userId, MONITOR, 1);

    await reorder.reorder(ana, previous.id, { overwrite: true });

    expect(await cartIds()).toEqual([KEYBOARD, MOUSE]);
  });

  it('comanda altcuiva (nici ADMIN) sau inexistenta: NotFound', async () => {
    for (const [who, id] of [
      [bob, previous.id],
      [admin, previous.id],
      [ana, uuid(9999)],
    ] as const) {
      await expect(reorder.reorder(who, id, noOverwrite)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    }
  });

  it('merge si dupa ce comanda veche a fost platita si expediata (se repeta liniile, nu starea)', async () => {
    await h.service.markPaid(previous.id);
    await h.service.markShipped(previous.id);

    const result = await reorder.reorder(ana, previous.id, noOverwrite);

    expect(result.cartCreated).toBe(true);
  });
});
