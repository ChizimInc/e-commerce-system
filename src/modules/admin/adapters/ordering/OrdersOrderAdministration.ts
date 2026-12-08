import { DomainError } from '../../../../shared';
import type { Order } from '../../../ordering/domain/Order';
import { ORDER_STATUSES } from '../../../ordering/domain/OrderTypes';
import type { OrderAdministration as OrderingAdministration } from '../../../ordering/ports/in/OrderAdministration';
import type { OrderAdministration, OrderOutcome } from '../../ports/out/OrderAdministration';

/**
 * Anti-corruption layer: `admin` lucreaza cu comenzile doar prin portul `OrderAdministration` al modulului `ordering`
 * (tranzitii fara efect direct asupra banilor sau coletului) si vede doar un rezumat al starii rezultate.
 */
export class OrdersOrderAdministration implements OrderAdministration {
  constructor(private readonly orders: OrderingAdministration) {}

  async cancel(orderId: string): Promise<OrderOutcome> {
    const cancelled = await this.orders.cancel(orderId);
    // Abonatii evenimentului (rambursarea) ruleaza inainte sa se intoarca `cancel`: starea finala poate fi deja REFUNDED.
    return this.outcome(orderId, cancelled);
  }

  async setStatus(orderId: string, status: string): Promise<OrderOutcome> {
    const target = ORDER_STATUSES.find((known) => known === status);
    if (!target) {
      throw new DomainError(`Status de comanda necunoscut: ${status}`, 'STATUS_CHANGE_NOT_ALLOWED');
    }
    return this.outcome(orderId, await this.orders.setStatus(orderId, target));
  }

  private async outcome(orderId: string, fallback: Order): Promise<OrderOutcome> {
    const current = (await this.orders.find(orderId)) ?? fallback;
    return {
      orderId: current.id,
      status: current.status,
      refunded: current.status === 'REFUNDED',
    };
  }
}
