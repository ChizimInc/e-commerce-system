import type { JsonObject } from '../../domain/AdminCommand';
import type { CommandFinish, CommandRecord } from '../../domain/CommandRecord';

/** Port de iesire: istoricul comenzilor de administrare (tabela `command_history`). */
export interface CommandHistory {
  /** Insereaza inregistrarea `PENDING`, inainte ca efectul comenzii sa fie aplicat. */
  begin(record: CommandRecord): Promise<void>;
  /** Inchide o inregistrare `PENDING` (`SUCCEEDED` / `FAILED`). */
  finish(id: string, outcome: CommandFinish): Promise<void>;
  findById(id: string): Promise<CommandRecord | null>;
  /** Cele mai noi primele (dupa ordinea executarii), plus totalul. */
  list(page: { limit: number; offset: number }): Promise<{ items: CommandRecord[]; total: number }>;
  /** Cea mai recenta comanda reusita, reversibila si inca neanulata; `null` daca nu exista. */
  latestUndoable(): Promise<CommandRecord | null>;
  /**
   * Revendica anularea (atomic): reuseste doar pentru o comanda reusita, reversibila si inca neanulata, deci doua anulari
   * simultane nu pot aplica `undo` de doua ori. `false` daca altcineva a revendicat-o deja (sau nu mai e anulabila).
   */
  claimUndo(id: string, by: string, at: Date): Promise<boolean>;
  /** Salveaza rezultatul unei anulari revendicate si reusite. */
  completeUndo(id: string, result: JsonObject): Promise<void>;
  /** Renunta la o revendicare al carei `undo` a esuat: comanda ramane anulabila. */
  releaseUndo(id: string): Promise<void>;
}
