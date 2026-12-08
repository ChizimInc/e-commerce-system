import type { CommandType, JsonObject } from './AdminCommand';

/** `PENDING` = inregistrata inainte de executie (ramane asa daca procesul cade la mijloc); apoi `SUCCEEDED` sau `FAILED`. */
export type CommandStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED';

export interface CommandError {
  readonly code: string;
  readonly message: string;
}

/** O intrare din istoricul auditabil: cine, ce, cand, cu ce parametri, cu ce rezultat, anulata sau nu. */
export interface CommandRecord {
  readonly id: string;
  readonly actorId: string;
  readonly type: CommandType;
  readonly params: JsonObject;
  readonly reversible: boolean;
  readonly status: CommandStatus;
  readonly result: JsonObject | null;
  /** Valorile de dinainte, necesare anularii; `null` la comenzile neanulabile sau esuate. */
  readonly undoState: JsonObject | null;
  readonly error: CommandError | null;
  readonly executedAt: Date;
  readonly finishedAt: Date | null;
  readonly undoneAt: Date | null;
  readonly undoneBy: string | null;
  readonly undoResult: JsonObject | null;
}

export interface CommandFinish {
  readonly status: 'SUCCEEDED' | 'FAILED';
  readonly result: JsonObject | null;
  readonly undoState: JsonObject | null;
  readonly error: CommandError | null;
  readonly finishedAt: Date;
}
