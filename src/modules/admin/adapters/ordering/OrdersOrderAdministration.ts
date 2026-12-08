import type { Order } from '../../../ordering/domain/Order';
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

  async markDelivered(orderId: string): Promise<OrderOutcome> {
    return this.outcome(orderId, await this.orders.markDelivered(orderId));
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
