import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryCommandHistory } from '../../../src/modules/admin/adapters/persistence/InMemoryCommandHistory';
import { CatalogProductAdministration } from '../../../src/modules/admin/adapters/catalog/CatalogProductAdministration';
import { AdminCommandFactory } from '../../../src/modules/admin/application/AdminCommandFactory';
import { AdminCommandInvoker } from '../../../src/modules/admin/application/AdminCommandInvoker';
import {
  CancelOrderCommand,
  ChangeOrderStatusCommand,
} from '../../../src/modules/admin/application/commands/orderCommands';
import {
  AdjustStockCommand,
  ChangeProductPriceCommand,
  SetProductActiveCommand,
} from '../../../src/modules/admin/application/commands/productCommands';
import {
  COMMAND_TYPES,
  COMMAND_REVERSIBILITY,
} from '../../../src/modules/admin/domain/AdminCommand';
import type {
  OrderAdministration,
  OrderOutcome,
} from '../../../src/modules/admin/ports/out/OrderAdministration';
import { InMemoryProductRepository } from '../../../src/modules/catalog/adapters/persistence/InMemoryProductRepository';
import { ProductMaintenanceService } from '../../../src/modules/catalog/application/ProductMaintenanceService';
import { DomainError, type Principal } from '../../../src/shared';
import { makeProduct } from '../../helpers/catalog-fixtures';
import { SequentialIdGenerator, uuid } from '../../helpers/ids';
import { silentLogger } from '../../helpers/silent-logger';

const PRODUCT = uuid(1);
const ORDER = uuid(500);
const admin: Principal = { userId: uuid(900), role: 'ADMIN' };
const customer: Principal = { userId: uuid(901), role: 'CUSTOMER' };

/** Comenzile (modulul `ordering`) sunt simulate: aici conteaza doar ce cere `admin`, nu efectele din spatele lor. */
class FakeOrderAdministration implements OrderAdministration {
  readonly calls: string[] = [];
  failWith: Error | null = null;

  cancel(orderId: string): Promise<OrderOutcome> {
    this.calls.push(`cancel:${orderId}`);
    return this.failWith
      ? Promise.reject(this.failWith)
      : Promise.resolve({ orderId, status: 'REFUNDED', refunded: true });
  }

  /** Regula "ce status se poate seta direct" e a modulului `ordering` (vezi OrderService.test): aici doar o refuza ca el. */
  setStatus(orderId: string, status: string): Promise<OrderOutcome> {
    this.calls.push(`status:${orderId}:${status}`);
    return status === 'DELIVERED'
      ? Promise.resolve({ orderId, status, refunded: false })
      : Promise.reject(new DomainError('refuzat de ordering', 'STATUS_CHANGE_NOT_ALLOWED'));
  }
}

describe('Comenzile de administrare (Command)', () => {
  let products: InMemoryProductRepository;
  let orders: FakeOrderAdministration;
  let history: InMemoryCommandHistory;
  let invoker: AdminCommandInvoker;
  let now: Date;

  const price = async () => (await products.findById(PRODUCT))?.price.amount;
  const stock = async () => (await products.findById(PRODUCT))?.stock;

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    await products.save(makeProduct({ id: PRODUCT, amount: 10_000, stock: 5 }));
    orders = new FakeOrderAdministration();
    history = new InMemoryCommandHistory();
    now = new Date('2026-12-01T10:00:00.000Z');
    invoker = new AdminCommandInvoker(
      new AdminCommandFactory(
        new CatalogProductAdministration(new ProductMaintenanceService(products, silentLogger)),
        orders,
      ),
      history,
      new SequentialIdGenerator(7000),
      () => {
        now = new Date(now.getTime() + 1_000);
        return now;
      },
      silentLogger,
    );
  });

  describe('comenzi concrete (execute / undo)', () => {
    const productAdmin = () =>
      new CatalogProductAdministration(new ProductMaintenanceService(products, silentLogger));

    it('ChangeProductPriceCommand: executa, apoi undo readuce pretul vechi', async () => {
      const command = new ChangeProductPriceCommand(productAdmin(), PRODUCT, 7_000);
      expect(command.reversible).toBe(true);

      const outcome = await command.execute();
      expect(await price()).toBe(7_000);
      expect(outcome.result).toMatchObject({ previousAmount: 10_000, amount: 7_000 });

      await command.undo(outcome.undoState ?? {});
      expect(await price()).toBe(10_000);
    });

    it('ChangeProductPriceCommand: undo refuza (UNDO_CONFLICT) daca pretul s-a schimbat intre timp', async () => {
      const command = new ChangeProductPriceCommand(productAdmin(), PRODUCT, 7_000);
      const outcome = await command.execute();
      await new ChangeProductPriceCommand(productAdmin(), PRODUCT, 6_000).execute();

      await expect(command.undo(outcome.undoState ?? {})).rejects.toMatchObject({
        code: 'UNDO_CONFLICT',
      });
      expect(await price()).toBe(6_000);
    });

    it('AdjustStockCommand: undo aplica ajustarea inversa, deci pastreaza vanzarile dintre timp', async () => {
      const command = new AdjustStockCommand(productAdmin(), PRODUCT, 10);
      const outcome = await command.execute();
      expect(await stock()).toBe(15);
      await products.adjustStock(PRODUCT, -4); // o vanzare intre timp

      await command.undo(outcome.undoState ?? {});

      expect(await stock()).toBe(1);
    });

    it('AdjustStockCommand: undo refuza (UNDO_CONFLICT) daca stocul nu mai permite ajustarea inversa', async () => {
      const command = new AdjustStockCommand(productAdmin(), PRODUCT, 10);
      const outcome = await command.execute();
      await products.adjustStock(PRODUCT, -12); // raman 3, iar inversul cere -10

      await expect(command.undo(outcome.undoState ?? {})).rejects.toMatchObject({
        code: 'UNDO_CONFLICT',
      });
      expect(await stock()).toBe(3);
    });

    it('SetProductActiveCommand: dezactiveaza si undo reactiveaza; refuza daca s-a schimbat intre timp', async () => {
      const command = new SetProductActiveCommand(productAdmin(), PRODUCT, false);
      const outcome = await command.execute();
      expect((await products.findById(PRODUCT))?.active).toBe(false);

      await command.undo(outcome.undoState ?? {});
      expect((await products.findById(PRODUCT))?.active).toBe(true);

      await expect(command.undo(outcome.undoState ?? {})).rejects.toMatchObject({
        code: 'UNDO_CONFLICT', // acum e deja activ, nu "dezactivat" cum cere anularea
      });
    });

    it('o stare de anulare corupta e refuzata explicit, nu ignorata', async () => {
      const command = new ChangeProductPriceCommand(productAdmin(), PRODUCT, 7_000);
      await expect(command.undo({ amount: 'x' })).rejects.toMatchObject({
        code: 'COMMAND_STATE_CORRUPT',
      });
    });

    it('CancelOrderCommand si ChangeOrderStatusCommand sunt neanulabile si refuza undo cu motivul', async () => {
      const cancel = new CancelOrderCommand(orders, ORDER);
      const deliver = new ChangeOrderStatusCommand(orders, ORDER, 'DELIVERED');
      expect([cancel.reversible, deliver.reversible]).toEqual([false, false]);

      await expect(cancel.undo({})).rejects.toMatchObject({
        code: 'COMMAND_NOT_UNDOABLE',
        message: expect.stringContaining('rambursarea') as string,
      });
      await expect(deliver.undo({})).rejects.toMatchObject({ code: 'COMMAND_NOT_UNDOABLE' });
    });

    it('ChangeOrderStatusCommand delega statusul modulului ordering, care decide ce se poate seta direct', async () => {
      const delivered = await new ChangeOrderStatusCommand(orders, ORDER, 'DELIVERED').execute();
      expect(delivered.result).toEqual({ orderId: ORDER, status: 'DELIVERED', refunded: false });

      await expect(
        new ChangeOrderStatusCommand(orders, ORDER, 'PAID').execute(),
      ).rejects.toMatchObject({
        code: 'STATUS_CHANGE_NOT_ALLOWED',
      });
      expect(orders.calls).toEqual([`status:${ORDER}:DELIVERED`, `status:${ORDER}:PAID`]);
    });

    it('fiecare tip are o decizie documentata de reversibilitate, potrivita cu clasa lui', () => {
      const factory = new AdminCommandFactory(productAdmin(), orders);
      const built = [
        factory.fromRequest({ type: 'CHANGE_PRODUCT_PRICE', productId: PRODUCT, amount: 1 }),
        factory.fromRequest({ type: 'ADJUST_STOCK', productId: PRODUCT, delta: 1 }),
        factory.fromRequest({ type: 'SET_PRODUCT_ACTIVE', productId: PRODUCT, active: false }),
        factory.fromRequest({ type: 'CANCEL_ORDER', orderId: ORDER }),
        factory.fromRequest({ type: 'CHANGE_ORDER_STATUS', orderId: ORDER, status: 'DELIVERED' }),
      ];
      expect(built.map((c) => c.type)).toEqual([...COMMAND_TYPES]);
      for (const command of built) {
        expect(command.reversible).toBe(COMMAND_REVERSIBILITY[command.type].reversible);
      }
      for (const type of COMMAND_TYPES) {
        const { reversible, reason } = COMMAND_REVERSIBILITY[type];
        expect(Boolean(reason)).toBe(!reversible); // orice refuz de undo are un motiv scris
      }
    });
  });

  describe('AdminCommandInvoker (executie + istoric)', () => {
    it('inregistreaza cine, ce, cand, parametri si rezultat', async () => {
      const record = await invoker.execute(admin, {
        type: 'CHANGE_PRODUCT_PRICE',
        productId: PRODUCT,
        amount: 7_000,
      });

      expect(record).toMatchObject({
        actorId: admin.userId,
        type: 'CHANGE_PRODUCT_PRICE',
        params: { productId: PRODUCT, amount: 7_000 },
        reversible: true,
        status: 'SUCCEEDED',
        result: { previousAmount: 10_000, amount: 7_000 },
        undoState: { previousAmount: 10_000, amount: 7_000 },
        error: null,
        undoneAt: null,
      });
      expect(record.executedAt.getTime()).toBeLessThan(record.finishedAt?.getTime() ?? 0);
      expect(await price()).toBe(7_000);
    });

    it('doar ADMIN poate rula comenzi, ruleaza anulari sau vede istoricul', async () => {
      const request = { type: 'SET_PRODUCT_ACTIVE', productId: PRODUCT, active: false } as const;
      await expect(invoker.execute(customer, request)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(invoker.history(customer, { limit: 10, offset: 0 })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(invoker.undoLast(customer)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect((await products.findById(PRODUCT))?.active).toBe(true);
      expect((await history.list({ limit: 10, offset: 0 })).total).toBe(0);
    });

    it('o comanda esuata ramane in istoric ca FAILED cu motivul, iar eroarea se propaga', async () => {
      await expect(
        invoker.execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: -50 }),
      ).rejects.toMatchObject({ code: 'STOCK_OUT_OF_RANGE' });

      const { items } = await invoker.history(admin, { limit: 10, offset: 0 });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        status: 'FAILED',
        error: { code: 'STOCK_OUT_OF_RANGE' },
        result: null,
        undoState: null,
      });
      expect(await stock()).toBe(5);
    });

    it('o eroare neasteptata se inregistreaza fara detalii interne', async () => {
      orders.failWith = new Error('conexiune DB cazuta: parola=secret');
      await expect(
        invoker.execute(admin, { type: 'CANCEL_ORDER', orderId: ORDER }),
      ).rejects.toThrow('conexiune');

      const { items } = await invoker.history(admin, { limit: 10, offset: 0 });
      expect(items[0]?.error).toEqual({
        code: 'COMMAND_ERROR',
        message: 'Eroare neasteptata la executia comenzii',
      });
    });

    it('istoricul are cele mai noi comenzi primele si se pagineaza', async () => {
      await invoker.execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: 1 });
      await invoker.execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: 2 });
      await invoker.execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: 3 });

      const first = await invoker.history(admin, { limit: 2, offset: 0 });
      const rest = await invoker.history(admin, { limit: 2, offset: 2 });

      expect(first.total).toBe(3);
      expect(first.items.map((r) => r.params['delta'])).toEqual([3, 2]);
      expect(rest.items.map((r) => r.params['delta'])).toEqual([1]);
    });

    it('comanda e scrisa PENDING inainte de efect (urma ramane daca procesul cade)', async () => {
      let seenDuringExecution: string | undefined;
      const spy = new AdminCommandInvoker(
        new AdminCommandFactory(
          {
            changePrice: async () => {
              seenDuringExecution = (await history.list({ limit: 1, offset: 0 })).items[0]?.status;
              return { productId: PRODUCT, currency: 'RON', previousAmount: 1, amount: 2 };
            },
            adjustStock: () => Promise.reject(new Error('neutilizat')),
            setActive: () => Promise.reject(new Error('neutilizat')),
          },
          orders,
        ),
        history,
        new SequentialIdGenerator(7500),
        () => now,
        silentLogger,
      );

      await spy.execute(admin, { type: 'CHANGE_PRODUCT_PRICE', productId: PRODUCT, amount: 2 });

      expect(seenDuringExecution).toBe('PENDING');
    });
  });

  describe('AdminCommandInvoker (anulare)', () => {
    it('undo anuleaza comanda, o marcheaza (cine, cand, rezultat) si nu se mai poate repeta', async () => {
      const done = await invoker.execute(admin, {
        type: 'CHANGE_PRODUCT_PRICE',
        productId: PRODUCT,
        amount: 7_000,
      });

      const undone = await invoker.undo(admin, done.id);

      expect(await price()).toBe(10_000);
      expect(undone).toMatchObject({
        id: done.id,
        status: 'SUCCEEDED',
        undoneBy: admin.userId,
        undoResult: { restoredAmount: 10_000 },
      });
      expect(undone.undoneAt).toBeInstanceOf(Date);
      await expect(invoker.undo(admin, done.id)).rejects.toMatchObject({
        code: 'COMMAND_ALREADY_UNDONE',
      });
      expect(await price()).toBe(10_000);
    });

    it('doua anulari simultane aplica undo o singura data', async () => {
      const done = await invoker.execute(admin, {
        type: 'ADJUST_STOCK',
        productId: PRODUCT,
        delta: 10,
      });

      const results = await Promise.allSettled([
        invoker.undo(admin, done.id),
        invoker.undo(admin, done.id),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(await stock()).toBe(5); // 5 + 10 - 10, nu 5 - 10 (refuzat) sau 5 + 10 - 20
    });

    it('anularea care esueaza (UNDO_CONFLICT) lasa comanda anulabila, nu "pe jumatate anulata"', async () => {
      const first = await invoker.execute(admin, {
        type: 'CHANGE_PRODUCT_PRICE',
        productId: PRODUCT,
        amount: 7_000,
      });
      await invoker.execute(admin, {
        type: 'CHANGE_PRODUCT_PRICE',
        productId: PRODUCT,
        amount: 6_000,
      });

      await expect(invoker.undo(admin, first.id)).rejects.toMatchObject({ code: 'UNDO_CONFLICT' });

      expect((await history.findById(first.id))?.undoneAt).toBeNull();
      // Anuland mai intai comanda mai noua, cea veche devine din nou anulabila.
      await invoker.undoLast(admin);
      await invoker.undo(admin, first.id);
      expect(await price()).toBe(10_000);
    });

    it.each([
      ['CANCEL_ORDER', { type: 'CANCEL_ORDER', orderId: ORDER }],
      ['CHANGE_ORDER_STATUS', { type: 'CHANGE_ORDER_STATUS', orderId: ORDER, status: 'DELIVERED' }],
    ] as const)(
      '%s este neanulabila: undo refuza cu COMMAND_NOT_UNDOABLE si motiv',
      async (_name, request) => {
        const done = await invoker.execute(admin, request);
        expect(done.reversible).toBe(false);
        expect(done.undoState).toBeNull();

        await expect(invoker.undo(admin, done.id)).rejects.toMatchObject({
          code: 'COMMAND_NOT_UNDOABLE',
          message: expect.stringContaining('extern') as string,
        });
        expect((await history.findById(done.id))?.undoneAt).toBeNull();
      },
    );

    it('o comanda esuata nu se poate anula (COMMAND_NOT_SUCCEEDED)', async () => {
      await invoker
        .execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: -50 })
        .catch(() => undefined);
      const failed = (await history.list({ limit: 1, offset: 0 })).items[0];

      await expect(invoker.undo(admin, failed?.id ?? '')).rejects.toMatchObject({
        code: 'COMMAND_NOT_SUCCEEDED',
      });
    });

    it('o comanda inexistenta da NOT_FOUND', async () => {
      await expect(invoker.undo(admin, uuid(404))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('undoLast anuleaza ultima comanda anulabila, sarind peste cele neanulabile, esuate sau anulate', async () => {
      const price1 = await invoker.execute(admin, {
        type: 'CHANGE_PRODUCT_PRICE',
        productId: PRODUCT,
        amount: 7_000,
      });
      const stock1 = await invoker.execute(admin, {
        type: 'ADJUST_STOCK',
        productId: PRODUCT,
        delta: 4,
      });
      await invoker.execute(admin, { type: 'CANCEL_ORDER', orderId: ORDER }); // neanulabila, cea mai noua
      await invoker
        .execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: -999 })
        .catch(() => undefined); // esuata

      const undoneStock = await invoker.undoLast(admin);
      expect(undoneStock.id).toBe(stock1.id);
      expect(await stock()).toBe(5);

      const undonePrice = await invoker.undoLast(admin);
      expect(undonePrice.id).toBe(price1.id);
      expect(await price()).toBe(10_000);

      await expect(invoker.undoLast(admin)).rejects.toMatchObject({ code: 'NOTHING_TO_UNDO' });
    });
  });
  describe('erori la scrierea istoricului (efectul s-a aplicat deja)', () => {
    /** Istoric care esueaza la cerere, ca sa simulam o baza cazuta DUPA ce comanda si-a facut efectul. */
    class FlakyHistory extends InMemoryCommandHistory {
      failFinishWith: 'SUCCEEDED' | 'FAILED' | null = null;
      failCompleteUndo = false;

      override finish(...args: Parameters<InMemoryCommandHistory['finish']>): Promise<void> {
        if (this.failFinishWith === args[1].status) {
          return Promise.reject(new Error('baza indisponibila'));
        }
        return super.finish(...args);
      }

      override completeUndo(
        ...args: Parameters<InMemoryCommandHistory['completeUndo']>
      ): Promise<void> {
        return this.failCompleteUndo
          ? Promise.reject(new Error('baza indisponibila'))
          : super.completeUndo(...args);
      }
    }

    let flaky: FlakyHistory;
    let flakyInvoker: AdminCommandInvoker;

    beforeEach(() => {
      flaky = new FlakyHistory();
      flakyInvoker = new AdminCommandInvoker(
        new AdminCommandFactory(
          new CatalogProductAdministration(new ProductMaintenanceService(products, silentLogger)),
          orders,
        ),
        flaky,
        new SequentialIdGenerator(9000),
        () => now,
        silentLogger,
      );
    });

    it('istoric care nu se poate inchide dupa un efect REUSIT: comanda nu e raportata ca esuata (raspuns SUCCEEDED, inregistrarea ramane PENDING)', async () => {
      flaky.failFinishWith = 'SUCCEEDED';

      const record = await flakyInvoker.execute(admin, {
        type: 'ADJUST_STOCK',
        productId: PRODUCT,
        delta: 3,
      });

      expect(record).toMatchObject({ status: 'SUCCEEDED', result: { stock: 8 }, error: null });
      expect(await stock()).toBe(8);
      expect((await flaky.findById(record.id))?.status).toBe('PENDING');
    });

    it('istoric care nu se poate inchide dupa un esec: se propaga eroarea comenzii, nu cea a istoricului', async () => {
      flaky.failFinishWith = 'FAILED';

      await expect(
        flakyInvoker.execute(admin, { type: 'ADJUST_STOCK', productId: PRODUCT, delta: -50 }),
      ).rejects.toMatchObject({ code: 'STOCK_OUT_OF_RANGE' });
    });

    it('rezultatul anularii nu se poate salva: efectul ramane aplicat o singura data, iar comanda nu se mai anuleaza', async () => {
      const done = await flakyInvoker.execute(admin, {
        type: 'ADJUST_STOCK',
        productId: PRODUCT,
        delta: 10,
      });
      flaky.failCompleteUndo = true;

      const undone = await flakyInvoker.undo(admin, done.id);

      expect(undone.undoneAt).not.toBeNull();
      expect(await stock()).toBe(5);
      await expect(flakyInvoker.undo(admin, done.id)).rejects.toMatchObject({
        code: 'COMMAND_ALREADY_UNDONE',
      });
      expect(await stock()).toBe(5); // nu 5 - 10 (refuzat) si nici dubla anulare
    });

    it('o stare de anulare ilizibila e un defect al datelor (nu eroare de client) si comanda ramane anulabila', async () => {
      const done = await flakyInvoker.execute(admin, {
        type: 'CHANGE_PRODUCT_PRICE',
        productId: PRODUCT,
        amount: 7_000,
      });
      await flaky.begin({
        ...done,
        id: uuid(777),
        params: { productId: PRODUCT }, // lipseste `amount`
        undoState: { previousAmount: 'x', amount: 7_000 },
        status: 'PENDING',
        result: null,
        finishedAt: null,
      });
      await flaky.finish(uuid(777), {
        status: 'SUCCEEDED',
        result: {},
        undoState: { previousAmount: 'x', amount: 7_000 },
        error: null,
        finishedAt: now,
      });

      const error: unknown = await flakyInvoker.undo(admin, uuid(777)).catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'COMMAND_STATE_CORRUPT' });
      expect(error).not.toBeInstanceOf(DomainError); // HTTP: 500, nu 422
      expect((await flaky.findById(uuid(777)))?.undoneAt).toBeNull();
    });
  });
});
