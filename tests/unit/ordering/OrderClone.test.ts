import { describe, expect, it } from 'vitest';
import { Money } from '../../../src/shared';
import { Cart } from '../../../src/modules/cart/domain/Cart';
import { makeLine, makeOrder } from '../../helpers/order-fixtures';
import { uuid } from '../../helpers/ids';

describe('Prototype: Order.clone()', () => {
  const lines = [
    makeLine({ itemId: uuid(1), quantity: 2 }),
    makeLine({ itemId: uuid(2), name: 'Mouse', unitPrice: Money.of(2_550, 'RON'), quantity: 1 }),
  ];
  const at = new Date('2026-05-05T10:00:00.000Z');

  it('copiaza liniile, adresa, metodele si pretul, dar cu id nou, data noua si starea NEW', () => {
    const original = makeOrder({ lines });

    const copy = original.clone(uuid(600), at);

    expect(copy.id).toBe(uuid(600));
    expect(copy.id).not.toBe(original.id);
    expect(copy.createdAt).toEqual(at);
    expect(copy.status).toBe('NEW');
    expect(copy.customerId).toBe(original.customerId);
    expect(copy.items.map((i) => [i.itemId, i.name, i.unitPrice.amount, i.quantity])).toEqual(
      original.items.map((i) => [i.itemId, i.name, i.unitPrice.amount, i.quantity]),
    );
    expect(copy.address.equals(original.address)).toBe(true);
    expect(copy.deliveryMethod).toBe(original.deliveryMethod);
    expect(copy.paymentMethod).toBe(original.paymentMethod);
    expect(copy.total.equals(original.total)).toBe(true);
  });

  it('copie profunda: liniile sunt obiecte noi, iar tabloul liniilor nu e partajat', () => {
    const original = makeOrder({ lines });

    const copy = original.clone(uuid(600), at);

    expect(copy.items).not.toBe(original.items);
    copy.items.forEach((item, index) => expect(item).not.toBe(original.items[index]));
  });

  it('nu mosteneste starea originalului: clona unei comenzi expediate sau anulate e NEW, fara paidAt', () => {
    const shipped = makeOrder({ lines }).pay().ship();
    const cancelled = makeOrder({ lines }).pay().cancel();

    for (const source of [shipped, cancelled]) {
      const copy = source.clone(uuid(601), at);
      expect(copy.status).toBe('NEW');
      expect(copy.paidAt).toBeNull();
      // clona are propriul ciclu de viata (se poate plati), iar sursa ramane neatinsa
      expect(copy.pay().status).toBe('PAID');
    }
    expect(shipped.status).toBe('SHIPPED');
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('clona e independenta: tranzitia ei nu schimba originalul', () => {
    const original = makeOrder({ lines });

    original.clone(uuid(600), at).pay();

    expect(original.status).toBe('NEW');
  });
});

describe('Prototype: Cart.clone()', () => {
  const cart = Cart.restore({
    id: uuid(10),
    userId: uuid(900),
    items: [
      { itemId: uuid(1), quantity: 2 },
      { itemId: uuid(2), quantity: 1 },
    ],
  });

  it('copiaza liniile sub un id nou, pentru acelasi utilizator', () => {
    const copy = cart.clone(uuid(11));

    expect(copy.id).toBe(uuid(11));
    expect(copy.userId).toBe(cart.userId);
    expect(copy.items).toEqual(cart.items);
  });

  it('copie profunda: liniile sunt obiecte noi si modificarea clonei nu atinge originalul', () => {
    const copy = cart.clone(uuid(11));

    expect(copy.items).not.toBe(cart.items);
    copy.items.forEach((item, index) => expect(item).not.toBe(cart.items[index]));
    expect(copy.addItem(uuid(3), 5).items).toHaveLength(3);
    expect(copy.removeItem(uuid(1)).items).toHaveLength(1);
    expect(cart.items).toHaveLength(2);
    expect(cart.quantityOf(uuid(1))).toBe(2);
  });
});
