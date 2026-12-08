import { ConflictError } from '../../../shared';

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export const COMMAND_TYPES = [
  'CHANGE_PRODUCT_PRICE',
  'ADJUST_STOCK',
  'SET_PRODUCT_ACTIVE',
  'CANCEL_ORDER',
  'CHANGE_ORDER_STATUS',
] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];

/**
 * Daca o comanda se poate anula si, daca nu, de ce. O comanda are `undo()` DOAR cand efectul ei se poate desface
 * sigur, tot prin operatii atomice si conditionate. Comenzile cu efecte externe nu se anuleaza: banii rambursati nu se
 * "ramburseaza inapoi", un client deja anuntat nu se "desanunta", iar o comanda livrata nu are tranzitie inapoi in
 * ciclul de viata.
 */
export const COMMAND_REVERSIBILITY: Record<
  CommandType,
  { reversible: boolean; reason: string | null }
> = {
  CHANGE_PRODUCT_PRICE: { reversible: true, reason: null },
  ADJUST_STOCK: { reversible: true, reason: null },
  SET_PRODUCT_ACTIVE: { reversible: true, reason: null },
  CANCEL_ORDER: {
    reversible: false,
    reason:
      'anularea declanseaza efecte externe care nu se pot desface sigur: rambursarea la furnizorul de plata, repunerea stocului si notificarea clientului',
  },
  CHANGE_ORDER_STATUS: {
    reversible: false,
    reason:
      'schimbarea statusului notifica clientul (efect extern), iar ciclul de viata al comenzii nu are tranzitii inapoi',
  },
};

/** Ce produce executia: rezultatul de afisat in istoric si starea de care are nevoie `undo` (valorile de dinainte). */
export interface CommandOutcome {
  readonly result: JsonObject;
  readonly undoState: JsonObject | null;
}

/** Eroarea clara pentru o anulare imposibila (nu un 500 sau o anulare partiala). */
export function notUndoable(type: CommandType): ConflictError {
  const { reason } = COMMAND_REVERSIBILITY[type];
  return new ConflictError(
    `Comanda ${type} nu se poate anula${reason ? `: ${reason}` : ''}`,
    'COMMAND_NOT_UNDOABLE',
  );
}

// Pattern: Command (Behavioral) – interfata comenzii de administrare: o operatie incapsulata ca obiect, cu execute() si, unde e sigur, undo()
/**
 * O operatie de administrare incapsulata ca obiect. `AdminCommandInvoker` o executa, o inregistreaza in istoric
 * (cine, ce, cand, parametri, rezultat) si, la cerere, o anuleaza folosind `undoState` salvat la executie, deci
 * anularea merge si dupa o repornire, pe o comanda reconstruita din istoric.
 */
export interface AdminCommand {
  readonly type: CommandType;
  readonly reversible: boolean;
  /** Parametrii cu care a fost creata comanda (se salveaza in istoric si permit reconstruirea). */
  params(): JsonObject;
  execute(): Promise<CommandOutcome>;
  /**
   * Desface efectul executiei, pornind de la `undoState`. La o comanda cu efecte externe (`reversible = false`)
   * refuza cu `ConflictError(COMMAND_NOT_UNDOABLE)`. Daca starea s-a schimbat intre timp, refuza cu
   * `ConflictError(UNDO_CONFLICT)` in loc sa calce peste modificarea mai noua.
   */
  undo(undoState: JsonObject): Promise<JsonObject>;
}

/** Baza comenzilor fara anulare: `undo()` refuza explicit, cu motivul din `COMMAND_REVERSIBILITY`. */
export abstract class IrreversibleCommand implements AdminCommand {
  abstract readonly type: CommandType;
  readonly reversible = false;

  abstract params(): JsonObject;
  abstract execute(): Promise<CommandOutcome>;

  undo(_undoState: JsonObject): Promise<JsonObject> {
    return Promise.reject(notUndoable(this.type));
  }
}

/**
 * Starea salvata in istoric nu se poate citi (camp lipsa, tip necunoscut): un defect al datelor, nu o greseala a clientului.
 * Nu e o `DomainError`, deci HTTP raspunde 500 (si se logheaza), nu 422; comanda ramane anulabila.
 */
export class CorruptCommandHistoryError extends Error {
  readonly code = 'COMMAND_STATE_CORRUPT';

  constructor(message: string) {
    super(message);
    this.name = 'CorruptCommandHistoryError';
  }
}
