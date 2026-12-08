import type { Prisma, PrismaClient } from '../../../../infrastructure/persistence/prisma-client';
import { orConflict } from '../../../../infrastructure/persistence/prisma-errors';
import { NotFoundError } from '../../../../shared';
import type { JsonObject } from '../../domain/AdminCommand';
import type { CommandFinish, CommandRecord } from '../../domain/CommandRecord';
import type { CommandHistory } from '../../ports/out/CommandHistory';

type HistoryRow = Prisma.CommandHistoryGetPayload<object>;

/** Coloanele JSON ale acestui tabel contin doar obiecte scrise de noi (nu valori JSON arbitrare). */
function asObject(value: unknown): JsonObject {
  return value as JsonObject;
}

function asObjectOrNull(value: unknown): JsonObject | null {
  return value === null || value === undefined ? null : asObject(value);
}

function toDomain(row: HistoryRow): CommandRecord {
  return {
    id: row.id,
    actorId: row.actorId,
    type: row.type,
    params: asObject(row.params),
    reversible: row.reversible,
    status: row.status,
    result: asObjectOrNull(row.result),
    undoState: asObjectOrNull(row.undoState),
    error: row.errorCode === null ? null : { code: row.errorCode, message: row.errorMessage ?? '' },
    executedAt: row.executedAt,
    finishedAt: row.finishedAt,
    undoneAt: row.undoneAt,
    undoneBy: row.undoneBy,
    undoResult: asObjectOrNull(row.undoResult),
  };
}

/**
 * Adaptor Prisma/PostgreSQL pentru `CommandHistory` (tabela `command_history`). Revendicarea anularii e un singur
 * `UPDATE ... WHERE` conditionat (compare-and-set), deci doua anulari simultane nu pot reusi amandoua.
 */
export class PrismaCommandHistory implements CommandHistory {
  constructor(private readonly prisma: PrismaClient) {}

  async begin(record: CommandRecord): Promise<void> {
    await orConflict(
      () =>
        this.prisma.commandHistory.create({
          data: {
            id: record.id,
            actorId: record.actorId,
            type: record.type,
            params: record.params,
            reversible: record.reversible,
            status: record.status,
            executedAt: record.executedAt,
          },
        }),
      'Comanda exista deja in istoric',
      'COMMAND_EXISTS',
    );
  }

  async finish(id: string, outcome: CommandFinish): Promise<void> {
    // Coloanele fara valoare se omit (raman NULL, cum le-a lasat `begin`): nu avem nevoie sa scriem explicit NULL.
    const { count } = await this.prisma.commandHistory.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: outcome.status,
        finishedAt: outcome.finishedAt,
        ...(outcome.result && { result: outcome.result }),
        ...(outcome.undoState && { undoState: outcome.undoState }),
        ...(outcome.error && {
          errorCode: outcome.error.code,
          errorMessage: outcome.error.message,
        }),
      },
    });
    if (count === 0) throw new NotFoundError('Comanda in asteptare', id);
  }

  async findById(id: string): Promise<CommandRecord | null> {
    const row = await this.prisma.commandHistory.findUnique({ where: { id } });
    return row ? toDomain(row) : null;
  }

  async list({
    limit,
    offset,
  }: {
    limit: number;
    offset: number;
  }): Promise<{ items: CommandRecord[]; total: number }> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.commandHistory.findMany({
        orderBy: { seq: 'desc' },
        skip: offset,
        take: limit,
      }),
      this.prisma.commandHistory.count(),
    ]);
    return { items: rows.map(toDomain), total };
  }

  async latestUndoable(): Promise<CommandRecord | null> {
    const row = await this.prisma.commandHistory.findFirst({
      where: { status: 'SUCCEEDED', reversible: true, undoneAt: null },
      orderBy: { seq: 'desc' },
    });
    return row ? toDomain(row) : null;
  }

  async claimUndo(id: string, by: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.commandHistory.updateMany({
      where: { id, status: 'SUCCEEDED', reversible: true, undoneAt: null },
      data: { undoneAt: at, undoneBy: by },
    });
    return count === 1;
  }

  async completeUndo(id: string, result: JsonObject): Promise<void> {
    const { count } = await this.prisma.commandHistory.updateMany({
      where: { id, undoneAt: { not: null } },
      data: { undoResult: result },
    });
    if (count === 0) throw new NotFoundError('Anulare revendicata pentru comanda', id);
  }

  async releaseUndo(id: string): Promise<void> {
    await this.prisma.commandHistory.updateMany({
      where: { id },
      data: { undoneAt: null, undoneBy: null },
    });
  }
}
