import type { Principal } from '../../../../shared';
import type { Order } from '../../../ordering/domain/Order';
import type { OrderStatus } from '../../../ordering/domain/OrderTypes';
import type {
  ListOrdersQuery,
  OrderPage,
  OrderUseCases,
  PlaceOrderInput,
} from '../../../ordering/ports/in/OrderUseCases';
import type { AdminCommands } from '../../ports/in/AdminCommands';

/**
 * Inlocuieste `OrderUseCases` in spatele `PATCH /orders/:id/status`: orice schimbare de status cerata de ADMIN trece prin
 * comenzile de administrare, deci intra in istoricul auditabil (cine, cand, cu ce rezultat). Restul operatiilor se
 * delega neschimbat. Statusurile cu efect real (PAID, SHIPPED, REFUNDED) sunt refuzate de comanda (`STATUS_CHANGE_NOT_ALLOWED`),
 * iar incercarea ramane in istoric ca FAILED.
 */
export class CommandBackedOrderUseCases implements OrderUseCases {
  constructor(
    private readonly orders: OrderUseCases,
    private readonly commands: AdminCommands,
  ) {}

  placeOrder(principal: Principal, input: PlaceOrderInput): Promise<Order> {
    return this.orders.placeOrder(principal, input);
  }

  listMyOrders(principal: Principal, query: ListOrdersQuery): Promise<OrderPage> {
    return this.orders.listMyOrders(principal, query);
  }

  getOrder(principal: Principal, orderId: string): Promise<Order> {
    return this.orders.getOrder(principal, orderId);
  }

  async changeStatus(principal: Principal, orderId: string, target: OrderStatus): Promise<Order> {
    await this.commands.execute(
      principal,
      target === 'CANCELLED'
        ? { type: 'CANCEL_ORDER', orderId }
        : { type: 'CHANGE_ORDER_STATUS', orderId, status: target },
    );
    // Comanda de dupa efecte: o anulare a unei comenzi platite se incheie in REFUNDED, nu in CANCELLED.
    return this.orders.getOrder(principal, orderId);
  }
}
