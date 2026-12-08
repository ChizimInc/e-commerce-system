import { ConflictError, NotFoundError } from '../../../../shared';
import type { JsonObject } from '../../domain/AdminCommand';
import type { CommandFinish, CommandRecord } from '../../domain/CommandRecord';
import type { CommandHistory } from '../../ports/out/CommandHistory';

function copy(record: CommandRecord): CommandRecord {
  return structuredClone(record);
}

/** Adaptor in-memory pentru `CommandHistory`; "cele mai noi primele" = ordinea inserarii inversata (ca `seq` la PostgreSQL). */
export class InMemoryCommandHistory implements CommandHistory {
  private readonly records: CommandRecord[] = [];

  begin(record: CommandRecord): Promise<void> {
    if (this.records.some((existing) => existing.id === record.id)) {
      return Promise.reject(new ConflictError('Comanda exista deja in istoric', 'COMMAND_EXISTS'));
    }
    this.records.push(copy(record));
    return Promise.resolve();
  }

  finish(id: string, outcome: CommandFinish): Promise<void> {
    const index = this.indexOf(id);
    if (index < 0) return Promise.reject(new NotFoundError('Comanda', id));
    const current = this.records[index] as CommandRecord;
    if (current.status !== 'PENDING') {
      return Promise.reject(new ConflictError('Comanda a fost deja inchisa', 'COMMAND_CLOSED'));
    }
    this.records[index] = copy({
      ...current,
      status: outcome.status,
      result: outcome.result,
      undoState: outcome.undoState,
      error: outcome.error,
      finishedAt: outcome.finishedAt,
    });
    return Promise.resolve();
  }

  findById(id: string): Promise<CommandRecord | null> {
    const found = this.records[this.indexOf(id)];
    return Promise.resolve(found ? copy(found) : null);
  }

  list({
    limit,
    offset,
  }: {
    limit: number;
    offset: number;
  }): Promise<{ items: CommandRecord[]; total: number }> {
    const newestFirst = [...this.records].reverse();
    return Promise.resolve({
      items: newestFirst.slice(offset, offset + limit).map(copy),
      total: newestFirst.length,
    });
  }

  latestUndoable(): Promise<CommandRecord | null> {
    const found = [...this.records].reverse().find((record) => this.isUndoable(record));
    return Promise.resolve(found ? copy(found) : null);
  }

  claimUndo(id: string, by: string, at: Date): Promise<boolean> {
    const index = this.indexOf(id);
    const current = this.records[index];
    if (!current || !this.isUndoable(current)) return Promise.resolve(false);
    this.records[index] = copy({ ...current, undoneAt: at, undoneBy: by });
    return Promise.resolve(true);
  }

  completeUndo(id: string, result: JsonObject): Promise<void> {
    const index = this.indexOf(id);
    const current = this.records[index];
    if (!current?.undoneAt) {
      return Promise.reject(
        new ConflictError('Anularea nu a fost revendicata', 'UNDO_NOT_CLAIMED'),
      );
    }
    this.records[index] = copy({ ...current, undoResult: result });
    return Promise.resolve();
  }

  releaseUndo(id: string): Promise<void> {
    const index = this.indexOf(id);
    const current = this.records[index];
    if (current && current.undoResult === null) {
      this.records[index] = copy({ ...current, undoneAt: null, undoneBy: null });
    }
    return Promise.resolve();
  }

  private isUndoable(record: CommandRecord): boolean {
    return record.status === 'SUCCEEDED' && record.reversible && record.undoneAt === null;
  }

  private indexOf(id: string): number {
    return this.records.findIndex((record) => record.id === id);
  }
}
