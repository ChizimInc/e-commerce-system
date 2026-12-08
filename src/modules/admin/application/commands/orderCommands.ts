import { DomainError } from '../../../../shared';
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

/** Statusurile pe care ADMIN le poate seta direct: restul au efecte reale si se ating doar prin fluxurile lor. */
export const DIRECT_STATUSES = ['DELIVERED'] as const;

const FLOW_OF: Record<string, string> = {
  PAID: 'plata (POST /orders/:id/payment sau POST /checkout)',
  SHIPPED: 'expedierea (POST /orders/:id/shipment)',
  REFUNDED: 'anularea unei comenzi platite, care declanseaza rambursarea (CANCEL_ORDER)',
  CANCELLED: 'comanda CANCEL_ORDER',
};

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
    if (this.status !== 'DELIVERED') {
      const flow = FLOW_OF[this.status];
      throw new DomainError(
        flow
          ? `Statusul ${this.status} nu se seteaza direct: se ajunge in el doar prin ${flow}`
          : `Statusul ${this.status} nu se poate seta direct`,
        'STATUS_CHANGE_NOT_ALLOWED',
      );
    }
    return { result: toResult(await this.orders.markDelivered(this.orderId)), undoState: null };
  }
}
