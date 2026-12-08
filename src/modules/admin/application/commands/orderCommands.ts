import {
  IrreversibleCommand,
  type CommandOutcome,
  type JsonObject,
} from '../../domain/AdminCommand';
import type { OrderAdministration, OrderOutcome } from '../../ports/out/OrderAdministration';

function toResult(outcome: OrderOutcome): JsonObject {
  return { orderId: outcome.orderId, status: outcome.status, refunded: outcome.refunded };
}

// Pattern: Command (Behavioral) – comanda concreta, NEANULABILA: anularea unei comenzi (rambursare + repunere de stoc + notificare = efecte externe)
export class CancelOrderCommand extends IrreversibleCommand {
  readonly type = 'CANCEL_ORDER';

  constructor(
    private readonly orders: OrderAdministration,
    private readonly orderId: string,
  ) {
    super();
  }

  params(): JsonObject {
    return { orderId: this.orderId };
  }

  async execute(): Promise<CommandOutcome> {
    return { result: toResult(await this.orders.cancel(this.orderId)), undoState: null };
  }
}

// Pattern: Command (Behavioral) – comanda concreta, NEANULABILA: schimbarea statusului comenzii (doar fara efect financiar sau logistic: DELIVERED)
export class ChangeOrderStatusCommand extends IrreversibleCommand {
  readonly type = 'CHANGE_ORDER_STATUS';

  constructor(
    private readonly orders: OrderAdministration,
    private readonly orderId: string,
    private readonly status: string,
  ) {
    super();
  }

  params(): JsonObject {
    return { orderId: this.orderId, status: this.status };
  }

  async execute(): Promise<CommandOutcome> {
    return {
      result: toResult(await this.orders.setStatus(this.orderId, this.status)),
      undoState: null,
    };
  }
}
