import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  type Clock,
  type IdGenerator,
  type Logger,
  type Principal,
} from '../../../shared';
import {
  CorruptCommandHistoryError,
  notUndoable,
  type CommandOutcome,
  type CommandType,
  type JsonObject,
} from '../domain/AdminCommand';
import type { CommandError, CommandFinish, CommandRecord } from '../domain/CommandRecord';
import type { AdminCommands, CommandHistoryPage, CommandRequest } from '../ports/in/AdminCommands';
import type { CommandHistory } from '../ports/out/CommandHistory';
import type { AdminCommandFactory } from './AdminCommandFactory';

/** Cate ori reincercam `undoLast` cand altcineva ne ia inainte comanda aleasa (anulare concurenta). */
const UNDO_LAST_ATTEMPTS = 3;

function describe(error: unknown): CommandError {
  if (error instanceof DomainError) return { code: error.code, message: error.message };
  return { code: 'COMMAND_ERROR', message: 'Eroare neasteptata la executia comenzii' };
}

// Pattern: Command (Behavioral) – invocatorul: executa comenzile, le inregistreaza in istoricul auditabil si le anuleaza (undo) fara sa stie ce face fiecare
export class AdminCommandInvoker implements AdminCommands {
  constructor(
    private readonly factory: AdminCommandFactory,
    private readonly records: CommandHistory,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  async execute(principal: Principal, request: CommandRequest): Promise<CommandRecord> {
    this.assertAdmin(principal);
    const command = this.factory.fromRequest(request);
    const id = this.ids.next();

    // Inregistrarea apare ca PENDING INAINTE de efect: daca procesul cade la mijloc, in istoric ramane urma incercarii.
    const pending: CommandRecord = {
      id,
      actorId: principal.userId,
      type: command.type,
      params: command.params(),
      reversible: command.reversible,
      status: 'PENDING',
      result: null,
      undoState: null,
      error: null,
      executedAt: this.clock(),
      finishedAt: null,
      undoneAt: null,
      undoneBy: null,
      undoResult: null,
    };
    await this.records.begin(pending);

    let outcome: CommandOutcome;
    try {
      outcome = await command.execute();
    } catch (error) {
      await this.closeAsFailed(id, command.type, error);
      throw error;
    }

    // Efectul s-a aplicat: de aici incolo o eroare la scrierea istoricului NU mai inseamna "comanda a esuat".
    const finish: CommandFinish = {
      status: 'SUCCEEDED',
      result: outcome.result,
      undoState: command.reversible ? outcome.undoState : null,
      error: null,
      finishedAt: this.clock(),
    };
    try {
      await this.records.finish(id, finish);
    } catch (error) {
      // Inregistrarea ramane PENDING (la fel ca la o cadere a procesului), dar raspunsul spune adevarul: comanda a reusit.
      this.logger.error('Comanda admin executata, dar istoricul nu a putut fi inchis', {
        commandId: id,
        type: command.type,
        error,
      });
      return { ...pending, ...finish };
    }
    this.logger.info('Comanda admin executata', { commandId: id, type: command.type });
    return this.require(id);
  }

  private async closeAsFailed(id: string, type: CommandType, error: unknown): Promise<void> {
    try {
      await this.records.finish(id, {
        status: 'FAILED',
        result: null,
        undoState: null,
        error: describe(error),
        finishedAt: this.clock(),
      });
    } catch (closeError) {
      // Nu mascam eroarea originala a comenzii cu una de la scrierea istoricului.
      this.logger.error('Comanda admin esuata, iar istoricul nu a putut fi inchis', {
        commandId: id,
        type,
        error: closeError,
      });
    }
    this.logger.warn('Comanda admin esuata', { commandId: id, type });
  }

  async history(
    principal: Principal,
    query: { limit: number; offset: number },
  ): Promise<CommandHistoryPage> {
    this.assertAdmin(principal);
    const page = await this.records.list(query);
    return { items: page.items, total: page.total, limit: query.limit, offset: query.offset };
  }

  async undo(principal: Principal, commandId: string): Promise<CommandRecord> {
    this.assertAdmin(principal);
    const record = await this.require(commandId);
    if (!record.reversible) throw notUndoable(record.type);
    if (record.status !== 'SUCCEEDED') {
      throw new ConflictError(
        `Comanda ${commandId} nu a reusit (status ${record.status}), deci nu are ce anula`,
        'COMMAND_NOT_SUCCEEDED',
      );
    }
    if (record.undoneAt) {
      throw new ConflictError(`Comanda ${commandId} a fost deja anulata`, 'COMMAND_ALREADY_UNDONE');
    }

    // Revendicare atomica: din doua anulari simultane, doar una trece mai departe.
    const claimed = await this.records.claimUndo(commandId, principal.userId, this.clock());
    if (!claimed) {
      throw new ConflictError(`Comanda ${commandId} a fost deja anulata`, 'COMMAND_ALREADY_UNDONE');
    }
    let result: JsonObject;
    try {
      if (!record.undoState) {
        throw new CorruptCommandHistoryError(
          `Comanda ${commandId} nu are starea necesara anularii`,
        );
      }
      result = await this.factory.fromRecord(record.type, record.params).undo(record.undoState);
    } catch (error) {
      // Anularea a esuat (ex. UNDO_CONFLICT) FARA sa aplice nimic: comanda ramane anulabila, nu "pe jumatate anulata".
      await this.records.releaseUndo(commandId);
      throw error;
    }
    // Efectul anularii s-a aplicat: revendicarea ramane (altfel o a doua anulare ar aplica ajustarea inversa de doua ori).
    try {
      await this.records.completeUndo(commandId, result);
    } catch (error) {
      this.logger.error('Comanda admin anulata, dar rezultatul anularii nu a putut fi salvat', {
        commandId,
        type: record.type,
        error,
      });
    }
    this.logger.info('Comanda admin anulata', { commandId, type: record.type });
    return this.require(commandId);
  }

  async undoLast(principal: Principal): Promise<CommandRecord> {
    this.assertAdmin(principal);
    for (let attempt = 0; attempt < UNDO_LAST_ATTEMPTS; attempt += 1) {
      const latest = await this.records.latestUndoable();
      if (!latest) {
        throw new ConflictError('Nu exista nicio comanda anulabila', 'NOTHING_TO_UNDO');
      }
      try {
        return await this.undo(principal, latest.id);
      } catch (error) {
        const lost = error instanceof ConflictError && error.code === 'COMMAND_ALREADY_UNDONE';
        if (!lost) throw error;
      }
    }
    throw new ConflictError('Nu exista nicio comanda anulabila', 'NOTHING_TO_UNDO');
  }

  private assertAdmin(principal: Principal): void {
    if (principal.role !== 'ADMIN') {
      throw new ForbiddenError('Doar administratorul poate rula comenzi de administrare');
    }
  }

  private async require(id: string): Promise<CommandRecord> {
    const record = await this.records.findById(id);
    if (!record) throw new NotFoundError('Comanda', id);
    return record;
  }
}
