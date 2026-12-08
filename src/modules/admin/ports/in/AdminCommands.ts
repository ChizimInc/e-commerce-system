import type { Principal } from '../../../../shared';
import type { CommandRecord } from '../../domain/CommandRecord';

export type CommandRequest =
  | { readonly type: 'CHANGE_PRODUCT_PRICE'; readonly productId: string; readonly amount: number }
  | { readonly type: 'ADJUST_STOCK'; readonly productId: string; readonly delta: number }
  | { readonly type: 'SET_PRODUCT_ACTIVE'; readonly productId: string; readonly active: boolean }
  | { readonly type: 'CANCEL_ORDER'; readonly orderId: string }
  | { readonly type: 'CHANGE_ORDER_STATUS'; readonly orderId: string; readonly status: string };

export interface CommandHistoryPage {
  readonly items: CommandRecord[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

/** Port de intrare: operatiile de administrare ca obiecte-comanda, cu istoric auditabil. Doar ADMIN (altfel `ForbiddenError`). */
export interface AdminCommands {
  /** Executa comanda si o inregistreaza; la esec, eroarea de domeniu se propaga, iar istoricul pastreaza incercarea ca `FAILED`. */
  execute(principal: Principal, request: CommandRequest): Promise<CommandRecord>;
  history(
    principal: Principal,
    query: { limit: number; offset: number },
  ): Promise<CommandHistoryPage>;
  /**
   * Anuleaza o comanda reusita si reversibila (altfel `COMMAND_NOT_UNDOABLE` / `COMMAND_NOT_SUCCEEDED` /
   * `COMMAND_ALREADY_UNDONE`, sau `UNDO_CONFLICT` daca starea s-a schimbat intre timp).
   */
  undo(principal: Principal, commandId: string): Promise<CommandRecord>;
  /** Anuleaza ultima comanda anulabila (sare peste cele neanulabile); `NOTHING_TO_UNDO` daca nu exista niciuna. */
  undoLast(principal: Principal): Promise<CommandRecord>;
}
