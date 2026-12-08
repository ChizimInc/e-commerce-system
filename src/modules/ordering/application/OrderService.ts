import {
  DomainError,
  ForbiddenError,
  NotFoundError,
  type DomainEvent,
  type EventBus,
  type IdGenerator,
  type Logger,
  type Principal,
} from '../../../shared';
import { Address } from '../domain/Address';
import type { Order } from '../domain/Order';
import { OrderBuilder } from '../domain/OrderBuilder';
import type { OrderStatus } from '../domain/OrderTypes';
import { eventForOrder } from '../domain/events/OrderEvents';
import type { PricingPolicy } from '../domain/pricing/PricingPolicy';
import type {
  ListOrdersQuery,
  OrderPage,
  OrderUseCases,
  PlaceOrderInput,
} from '../ports/in/OrderUseCases';
import type { OrderAdministration } from '../ports/in/OrderAdministration';
import type { OrderFulfillment } from '../ports/in/OrderFulfillment';
import type { OrderSettlement } from '../ports/in/OrderSettlement';
import type { CartSource } from '../ports/out/CartSource';
import type { OrderCatalog } from '../ports/out/OrderCatalog';
import type { ConsumedCartLine, OrderPlacement } from '../ports/out/OrderPlacement';
import type { OrderRepository } from '../ports/out/OrderRepository';
import { aggregateStock } from './stockRequirements';
import type { CheckoutLine, CheckoutValidator } from './validation/CheckoutValidator';

/**
 * Cazurile de utilizare ale comenzilor: creare din cos, istoric, detalii, schimbare de status (admin)
 * si, pentru modulele `payments` si `shipping`, decontarea (PAID / REFUNDED) dupa miscarea banilor, respectiv
 * expedierea (SHIPPED) dupa ce curierul a preluat coletul.
 */
export class OrderService
  implements OrderUseCases, OrderSettlement, OrderFulfillment, OrderAdministration
{
  /**
   * @param validation capul lantului de validare a checkout-ului (Chain of Responsibility), asamblat in
   *   composition root: verigi noi se adauga acolo, fara sa se modifice acest serviciu.
   * @param pricing regulile de pret (reduceri, TVA) aplicate la crearea comenzii
   * @param events magistrala pe care se publica evenimentele de domeniu, dupa ce tranzitia a fost salvata
   */
  constructor(
    private readonly orders: OrderRepository,
    private readonly cart: CartSource,
    private readonly catalog: OrderCatalog,
    private readonly placement: OrderPlacement,
    private readonly validation: CheckoutValidator,
    private readonly pricing: PricingPolicy,
    private readonly events: EventBus,
    private readonly ids: IdGenerator,
    private readonly logger: Logger,
  ) {}

  async placeOrder(principal: Principal, input: PlaceOrderInput): Promise<Order> {
    const cartLines = await this.cart.linesOf(principal.userId);
    const resolved = await this.resolve(cartLines);

    const order = OrderBuilder.forOrder(this.ids.next())
      .customer(principal.userId)
      .addItems(
        resolved.map(({ item, quantity }) => ({
          itemId: item.id,
          name: item.name,
          unitPrice: item.unitPrice,
          quantity,
        })),
      )
      .shippingAddress(Address.of(input.address))
      .delivery(input.deliveryMethod)
      .payment(input.paymentMethod)
      .pricing(this.pricing)
      .build();

    // Lantul de validare ruleaza inainte de plasare: prima veriga care refuza opreste comanda.
    await this.validation.validate({ order, lines: resolved });

    await this.placement.place({ order, stock: aggregateStock(resolved), cartLines });
    this.logger.info('Comanda plasata', {
      orderId: order.id,
      customerId: order.customerId,
      total: order.total.toString(),
    });
    await this.emit(eventForOrder(order, new Date()));
    return order;
  }

  async listMyOrders(principal: Principal, query: ListOrdersQuery): Promise<OrderPage> {
    const { items, total } = await this.orders.findByCustomerId({
      customerId: principal.userId,
      limit: query.limit,
      offset: query.offset,
    });
    return { items, total, limit: query.limit, offset: query.offset };
  }

  async getOrder(principal: Principal, orderId: string): Promise<Order> {
    const order = await this.orders.findById(orderId);
    // Comanda altcuiva se raporteaza ca inexistenta (nu 403), ca sa nu confirmam ca exista.
    if (!order || (principal.role !== 'ADMIN' && order.customerId !== principal.userId)) {
      throw new NotFoundError('Comanda', orderId);
    }
    return order;
  }

  async changeStatus(principal: Principal, orderId: string, target: OrderStatus): Promise<Order> {
    if (principal.role !== 'ADMIN') throw new ForbiddenError();
    return this.setStatus(orderId, target, { adminId: principal.userId });
  }

  /**
   * Singurul drum prin care o cerere "seteaza statusul X" ajunge in ciclul de viata. PAID, SHIPPED si REFUNDED au efecte
   * reale (banii, coletul) si se fac doar prin fluxurile lor (plata, expedierea, rambursarea la anularea unei comenzi
   * platite): o schimbare de status fara efect ar lasa comanda intr-o stare care nu corespunde realitatii.
   */
  setStatus(
    orderId: string,
    target: OrderStatus,
    actor: Record<string, string> = { actor: 'admin' },
  ): Promise<Order> {
    if (target === 'CANCELLED' || target === 'DELIVERED') {
      return this.transition(orderId, target, actor);
    }
    return Promise.reject(statusChangeNotAllowed(target));
  }

  cancel(orderId: string): Promise<Order> {
    return this.transition(orderId, 'CANCELLED', { actor: 'admin' });
  }

  find(orderId: string): Promise<Order | null> {
    return this.orders.findById(orderId);
  }

  markPaid(orderId: string): Promise<Order> {
    return this.transition(orderId, 'PAID', { actor: 'payments' });
  }

  markShipped(orderId: string): Promise<Order> {
    return this.transition(orderId, 'SHIPPED', { actor: 'shipping' });
  }

  /** Idempotent: o comanda deja rambursata (ex. de ADMIN, sau la a doua procesare a aceleiasi anulari) ramane neschimbata. */
  async markRefunded(orderId: string): Promise<Order> {
    const order = await this.orders.findById(orderId);
    if (order?.status === 'REFUNDED') return order;
    return this.transition(orderId, 'REFUNDED', { actor: 'payments' });
  }

  /** Aplica tranzitia ceruta (State o valideaza), o salveaza cu concurenta optimista si abia apoi publica evenimentul. */
  private async transition(
    orderId: string,
    target: OrderStatus,
    actor: Record<string, string>,
  ): Promise<Order> {
    const order = await this.orders.findById(orderId);
    if (!order) throw new NotFoundError('Comanda', orderId);

    const updated = order.transitionTo(target);
    await this.orders.updateStatus(updated, order.status);
    this.logger.info('Status comanda schimbat', {
      orderId,
      from: order.status,
      to: updated.status,
      ...actor,
    });
    await this.emit(eventForOrder(updated, new Date()));
    return updated;
  }

  /**
   * Publica un eveniment DUPA ce schimbarea a fost salvata. Un eveniment care nu poate fi livrat nu
   * trebuie sa strice comanda deja salvata, deci erorile se logheaza, nu se propaga.
   */
  private async emit(event: DomainEvent | null): Promise<void> {
    if (!event) return;
    try {
      await this.events.publish(event);
    } catch (error) {
      this.logger.error('Evenimentul nu a putut fi publicat', { eventType: event.type, error });
    }
  }

  /** Rezolva liniile cosului cu datele curente din catalog; stocul se verifica apoi in lantul de validare. */
  private async resolve(lines: readonly ConsumedCartLine[]): Promise<CheckoutLine[]> {
    return Promise.all(
      lines.map(async ({ itemId, quantity }) => {
        const item = await this.catalog.find(itemId);
        if (!item) throw new NotFoundError('Produs', itemId);
        return { item, quantity };
      }),
    );
  }
}

const FLOW_OF: Partial<Record<OrderStatus, string>> = {
  PAID: 'plata (POST /orders/:id/payment sau POST /checkout)',
  SHIPPED: 'expedierea (POST /orders/:id/shipment)',
  REFUNDED: 'anularea unei comenzi platite, care declanseaza rambursarea',
};

function statusChangeNotAllowed(target: OrderStatus): DomainError {
  const flow = FLOW_OF[target];
  return new DomainError(
    flow
      ? `Statusul ${target} nu se seteaza direct: se ajunge in el doar prin ${flow}`
      : `Statusul ${target} nu se poate seta direct`,
    'STATUS_CHANGE_NOT_ALLOWED',
  );
}
