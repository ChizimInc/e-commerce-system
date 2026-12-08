import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../src/infrastructure/persistence/prisma-client';
import { InMemoryCommandHistory } from '../../src/modules/admin/adapters/persistence/InMemoryCommandHistory';
import { PrismaCommandHistory } from '../../src/modules/admin/adapters/persistence/PrismaCommandHistory';
import type { CommandRecord } from '../../src/modules/admin/domain/CommandRecord';
import type { CommandHistory } from '../../src/modules/admin/ports/out/CommandHistory';

interface Harness {
  history: CommandHistory;
  cleanup: (ids: string[]) => Promise<void>;
  /** Doar PostgreSQL: scrieri brute care trebuie sa se loveasca de constrangerile din baza. */
  raw?: { insert: (record: CommandRecord) => Promise<void> };
}

const T0 = new Date('2026-12-01T10:00:00.123Z');
const T1 = new Date('2026-12-01T10:00:05.456Z');

/** Contractul `CommandHistory`, rulat pe fiecare adaptor. */
function contract(name: string, create: () => Harness, enabled = true): void {
  describe.skipIf(!enabled)(`Contract istoric comenzi admin: ${name}`, () => {
    const { history, cleanup, raw } = create();
    const created: string[] = [];
    const actor = randomUUID();
    const other = randomUUID();

    afterAll(() => cleanup(created));

    const pending = (overrides: Partial<CommandRecord> = {}): CommandRecord => {
      const id = randomUUID();
      created.push(id);
      return {
        id,
        actorId: actor,
        type: 'CHANGE_PRODUCT_PRICE',
        params: { productId: randomUUID(), amount: 7_000 },
        reversible: true,
        status: 'PENDING',
        result: null,
        undoState: null,
        error: null,
        executedAt: T0,
        finishedAt: null,
        undoneAt: null,
        undoneBy: null,
        undoResult: null,
        ...overrides,
      };
    };

    const succeeded = async (overrides: Partial<CommandRecord> = {}): Promise<CommandRecord> => {
      const record = pending(overrides);
      await history.begin(record);
      await history.finish(record.id, {
        status: 'SUCCEEDED',
        result: { previousAmount: 10_000, amount: 7_000 },
        undoState: record.reversible ? { previousAmount: 10_000, amount: 7_000 } : null,
        error: null,
        finishedAt: T1,
      });
      return record;
    };

    it('begin salveaza inregistrarea PENDING, cu toate campurile', async () => {
      const record = pending();
      await history.begin(record);

      expect(await history.findById(record.id)).toEqual(record);
    });

    it('finish inchide o inregistrare PENDING cu rezultatul si starea de anulare', async () => {
      const record = pending();
      await history.begin(record);

      await history.finish(record.id, {
        status: 'SUCCEEDED',
        result: { amount: 7_000, nested: { ok: true } },
        undoState: { previousAmount: 10_000 },
        error: null,
        finishedAt: T1,
      });

      expect(await history.findById(record.id)).toEqual({
        ...record,
        status: 'SUCCEEDED',
        result: { amount: 7_000, nested: { ok: true } },
        undoState: { previousAmount: 10_000 },
        finishedAt: T1,
      });
    });

    it('o comanda esuata pastreaza codul si mesajul erorii', async () => {
      const record = pending();
      await history.begin(record);

      await history.finish(record.id, {
        status: 'FAILED',
        result: null,
        undoState: null,
        error: { code: 'STOCK_OUT_OF_RANGE', message: 'Stocul iese din interval' },
        finishedAt: T1,
      });

      expect(await history.findById(record.id)).toMatchObject({
        status: 'FAILED',
        error: { code: 'STOCK_OUT_OF_RANGE', message: 'Stocul iese din interval' },
        result: null,
      });
    });

    it('o inregistrare deja inchisa nu se mai inchide, iar una inexistenta nu exista', async () => {
      const record = await succeeded();

      await expect(
        history.finish(record.id, {
          status: 'FAILED',
          result: null,
          undoState: null,
          error: { code: 'X', message: 'x' },
          finishedAt: T1,
        }),
      ).rejects.toThrow();
      expect((await history.findById(record.id))?.status).toBe('SUCCEEDED');
      expect(await history.findById(randomUUID())).toBeNull();
    });

    it('acelasi id nu se inregistreaza de doua ori', async () => {
      const record = pending();
      await history.begin(record);

      await expect(history.begin(record)).rejects.toMatchObject({ code: 'COMMAND_EXISTS' });
    });

    it('list: cele mai noi primele, cu total si paginare', async () => {
      const a = await succeeded();
      const b = await succeeded();
      const c = await succeeded();

      const page = await history.list({ limit: 3, offset: 0 });
      expect(page.items.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
      expect(page.total).toBeGreaterThanOrEqual(3);

      const second = await history.list({ limit: 1, offset: 1 });
      expect(second.items.map((r) => r.id)).toEqual([b.id]);
    });

    it('latestUndoable: ultima comanda reusita, reversibila si neanulata', async () => {
      const reversible = await succeeded();
      await succeeded({
        reversible: false,
        type: 'CANCEL_ORDER',
        params: { orderId: randomUUID() },
      });
      const failed = pending();
      await history.begin(failed);
      await history.finish(failed.id, {
        status: 'FAILED',
        result: null,
        undoState: null,
        error: { code: 'X', message: 'x' },
        finishedAt: T1,
      });
      const stillPending = pending();
      await history.begin(stillPending);

      // cele mai noi (neanulabila, esuata, PENDING) sunt sarite
      expect((await history.latestUndoable())?.id).toBe(reversible.id);

      expect(await history.claimUndo(reversible.id, actor, T1)).toBe(true);
      expect((await history.latestUndoable())?.id).not.toBe(reversible.id);
    });

    it('claimUndo reuseste o singura data (compare-and-set), chiar daca e apelat simultan', async () => {
      const record = await succeeded();

      const claims = await Promise.all([
        history.claimUndo(record.id, actor, T1),
        history.claimUndo(record.id, other, T1),
        history.claimUndo(record.id, actor, T1),
      ]);

      expect(claims.filter(Boolean)).toHaveLength(1);
      const stored = await history.findById(record.id);
      expect(stored?.undoneAt).toEqual(T1);
      expect([actor, other]).toContain(stored?.undoneBy);
    });

    it('claimUndo refuza comenzile neanulabile, esuate, PENDING sau inexistente', async () => {
      const irreversible = await succeeded({ reversible: false, type: 'CANCEL_ORDER' });
      const failed = pending();
      await history.begin(failed);
      await history.finish(failed.id, {
        status: 'FAILED',
        result: null,
        undoState: null,
        error: { code: 'X', message: 'x' },
        finishedAt: T1,
      });
      const stillPending = pending();
      await history.begin(stillPending);

      expect(await history.claimUndo(irreversible.id, actor, T1)).toBe(false);
      expect(await history.claimUndo(failed.id, actor, T1)).toBe(false);
      expect(await history.claimUndo(stillPending.id, actor, T1)).toBe(false);
      expect(await history.claimUndo(randomUUID(), actor, T1)).toBe(false);
    });

    it('completeUndo salveaza rezultatul, iar releaseUndo readuce comanda la anulabila', async () => {
      const done = await succeeded();
      await history.claimUndo(done.id, actor, T1);
      await history.completeUndo(done.id, { restoredAmount: 10_000 });
      expect(await history.findById(done.id)).toMatchObject({
        undoneAt: T1,
        undoneBy: actor,
        undoResult: { restoredAmount: 10_000 },
      });

      const released = await succeeded();
      await history.claimUndo(released.id, actor, T1);
      await history.releaseUndo(released.id);
      expect(await history.findById(released.id)).toMatchObject({ undoneAt: null, undoneBy: null });
      expect(await history.claimUndo(released.id, other, T1)).toBe(true);
    });

    it('completeUndo fara revendicare este refuzat', async () => {
      const record = await succeeded();

      await expect(history.completeUndo(record.id, { x: 1 })).rejects.toThrow();
    });

    describe.skipIf(!raw)('constrangerile din baza de date', () => {
      it('o comanda esuata trebuie sa aiba cod de eroare, iar una reusita nu', async () => {
        await expect(
          raw?.insert(pending({ status: 'FAILED', error: null })) ?? Promise.resolve(),
        ).rejects.toThrow();
        await expect(
          raw?.insert(pending({ status: 'SUCCEEDED', error: { code: 'X', message: 'x' } })) ??
            Promise.resolve(),
        ).rejects.toThrow();
      });

      it('doar o comanda reusita si reversibila poate fi marcata anulata', async () => {
        await expect(
          raw?.insert(pending({ status: 'PENDING', undoneAt: T1, undoneBy: actor })) ??
            Promise.resolve(),
        ).rejects.toThrow();
        await expect(
          raw?.insert(
            pending({ status: 'SUCCEEDED', reversible: false, undoneAt: T1, undoneBy: actor }),
          ) ?? Promise.resolve(),
        ).rejects.toThrow();
        await expect(
          raw?.insert(pending({ status: 'SUCCEEDED', undoneAt: T1, undoneBy: null })) ??
            Promise.resolve(),
        ).rejects.toThrow();
      });
    });
  });
}

contract('in-memory', () => ({
  history: new InMemoryCommandHistory(),
  cleanup: () => Promise.resolve(),
}));

const databaseUrl = process.env['DATABASE_URL'];

contract(
  'Prisma/PostgreSQL',
  () => {
    const prisma = createPrismaClient(databaseUrl ?? 'postgresql://invalid');
    return {
      history: new PrismaCommandHistory(prisma),
      cleanup: async (ids) => {
        await prisma.commandHistory.deleteMany({ where: { id: { in: ids } } });
        await prisma.$disconnect();
      },
      raw: {
        insert: async (record) => {
          await prisma.commandHistory.create({
            data: {
              id: record.id,
              actorId: record.actorId,
              type: record.type,
              params: record.params,
              reversible: record.reversible,
              status: record.status,
              errorCode: record.error?.code ?? null,
              errorMessage: record.error?.message ?? null,
              executedAt: record.executedAt,
              undoneAt: record.undoneAt,
              undoneBy: record.undoneBy,
            },
          });
        },
      },
    };
  },
  Boolean(databaseUrl),
);
