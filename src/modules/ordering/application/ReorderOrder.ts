import { NotFoundError, type IdGenerator, type Logger, type Principal } from '../../../shared';
import type { OrderItem } from '../domain/OrderItem';
import type { ReorderLineReport, ReorderResult, ReorderUseCase } from '../ports/in/ReorderUseCase';
import type { OrderCatalog } from '../ports/out/OrderCatalog';
import type { OrderRepository } from '../ports/out/OrderRepository';
import type { ReorderCart } from '../ports/out/ReorderCart';

/**
 * Re-comanda (FR11): cloneaza comanda anterioara (Prototype), apoi reimprospateaza fiecare linie clonata cu datele
 * CURENTE din catalog (pret si stoc, nu cele din comanda veche) si pune in cos ce se mai poate cumpara.
 * Raporteaza liniile indisponibile, reduse la stoc si cele al caror pret s-a schimbat.
 */
export class ReorderOrder implements ReorderUseCase {
  constructor(
    private readonly orders: OrderRepository,
    private readonly catalog: OrderCatalog,
    private readonly cart: ReorderCart,
    private readonly ids: IdGenerator,
    private readonly logger: Logger,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async reorder(
    principal: Principal,
    orderId: string,
    { overwrite }: { overwrite: boolean },
  ): Promise<ReorderResult> {
    const source = await this.orders.findById(orderId);
    // Comanda altcuiva se raporteaza ca inexistenta, ca la `getOrder` (nici ADMIN nu re-comanda in locul clientului).
    if (!source || source.customerId !== principal.userId) {
      throw new NotFoundError('Comanda', orderId);
    }

    const draft = source.clone(this.ids.next(), this.clock());
    const lines = await Promise.all(draft.items.map((item) => this.refresh(item)));

    const addable = lines
      .filter((line) => line.addedQuantity > 0)
      .map(({ itemId, addedQuantity }) => ({ itemId, quantity: addedQuantity }));
    const cart =
      addable.length === 0
        ? null
        : await this.cart.replace(principal.userId, addable, { overwrite });

    this.logger.info('Re-comanda', {
      orderId,
      customerId: principal.userId,
      cartCreated: cart !== null,
      unavailable: lines.filter((line) => line.availability === 'UNAVAILABLE').length,
      priceChanged: lines.filter((line) => line.priceChanged).length,
    });
    return { sourceOrderId: source.id, cartCreated: cart !== null, cart, lines };
  }

  /** Compara o linie a prototipului cu catalogul de acum. */
  private async refresh(item: OrderItem): Promise<ReorderLineReport> {
    const current = await this.catalog.find(item.itemId);
    const base = {
      itemId: item.itemId,
      name: item.name,
      requestedQuantity: item.quantity,
      previousUnitPrice: item.unitPrice,
    };
    if (!current) {
      return {
        ...base,
        availability: 'UNAVAILABLE',
        reason: 'NOT_FOUND',
        addedQuantity: 0,
        currentUnitPrice: null,
        priceChanged: false,
      };
    }
    const priceChanged = !current.unitPrice.equals(item.unitPrice);
    const added = Math.min(item.quantity, current.availableStock);
    return {
      ...base,
      name: current.name,
      availability: added === 0 ? 'UNAVAILABLE' : added < item.quantity ? 'REDUCED' : 'AVAILABLE',
      reason: added === 0 ? 'OUT_OF_STOCK' : null,
      addedQuantity: added,
      currentUnitPrice: current.unitPrice,
      priceChanged,
    };
  }
}
