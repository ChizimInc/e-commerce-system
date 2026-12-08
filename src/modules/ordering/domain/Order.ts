import { DomainError, type Money } from '../../../shared';
import type { Address } from './Address';
import { MAX_ORDER_LINES, type OrderItem } from './OrderItem';
import type { DeliveryMethod, OrderStatus, PaymentMethod } from './OrderTypes';
import type { PriceBreakdown } from './pricing/PriceBreakdown';
import { invalidTransition, type OrderState } from './state/OrderState';
import { NewState } from './state/NewState';
import { stateFor } from './state/orderStates';

export interface OrderProps {
  readonly id: string;
  readonly customerId: string;
  readonly items: readonly OrderItem[];
  readonly address: Address;
  readonly deliveryMethod: DeliveryMethod;
  readonly paymentMethod: PaymentMethod;
  /** Rezultatul calculului de pret (subtotal, reducere, TVA, total), copiat in comanda la creare. */
  readonly price: PriceBreakdown;
  readonly createdAt: Date;
}

export interface RestoreOrderProps extends OrderProps {
  readonly status: OrderStatus;
  /** Momentul platii; `null` daca comanda nu a fost platita niciodata (de aici se stie si daca o anulare e rambursabila). */
  readonly paidAt: Date | null;
}

/** Tranzitiile cerute din exterior (admin) dupa statusul-tinta; fiecare ruleaza metoda corespunzatoare. */
const TRANSITIONS: Record<OrderStatus, (order: Order, at: Date) => Order> = {
  NEW: (order) => {
    throw invalidTransition(order.status, 'NEW');
  },
  PAID: (order, at) => order.pay(at),
  SHIPPED: (order) => order.ship(),
  DELIVERED: (order) => order.deliver(),
  CANCELLED: (order) => order.cancel(),
  REFUNDED: (order) => order.refund(),
};

// Pattern: State (Behavioral) – contextul: Order isi delega ciclul de viata obiectului-stare curent (vezi domain/state/)
// Pattern: Prototype (Creational) – Order.clone(): copie profunda a unei comenzi existente, cu identitate si stare noi (re-comanda, FR11)
/**
 * Comanda (agregat). Imutabila: o tranzitie intoarce o comanda noua, deci una refuzata nu poate
 * lasa comanda intr-o stare partiala. Ciclul de viata este delegat obiectului-stare (State).
 */
export class Order {
  readonly id: string;
  readonly customerId: string;
  readonly items: readonly OrderItem[];
  readonly address: Address;
  readonly deliveryMethod: DeliveryMethod;
  readonly paymentMethod: PaymentMethod;
  readonly price: PriceBreakdown;
  readonly createdAt: Date;
  readonly paidAt: Date | null;
  private readonly state: OrderState;

  private constructor(props: OrderProps, state: OrderState, paidAt: Date | null) {
    this.id = props.id;
    this.customerId = props.customerId;
    this.items = props.items;
    this.address = props.address;
    this.deliveryMethod = props.deliveryMethod;
    this.paymentMethod = props.paymentMethod;
    this.price = props.price;
    this.createdAt = props.createdAt;
    this.paidAt = paidAt;
    this.state = state;
  }

  /** O comanda noua porneste mereu in starea NEW. De obicei se construieste prin `OrderBuilder`. */
  static create(props: OrderProps): Order {
    Order.assertInvariants(props);
    return new Order(props, new NewState(), null);
  }

  /** Reconstruieste o comanda salvata (repository-urile), cu starea ei. */
  static restore(props: RestoreOrderProps): Order {
    Order.assertInvariants(props);
    return new Order(props, stateFor(props.status, props.paidAt !== null), props.paidAt);
  }

  get status(): OrderStatus {
    return this.state.status;
  }

  /** Totalul de plata (dupa reducere si TVA). */
  get total(): Money {
    return this.price.total;
  }

  pay(at: Date = new Date()): Order {
    return this.moveTo(this.state.pay(), at);
  }

  ship(): Order {
    return this.moveTo(this.state.ship(), this.paidAt);
  }

  deliver(): Order {
    return this.moveTo(this.state.deliver(), this.paidAt);
  }

  cancel(): Order {
    return this.moveTo(this.state.cancel(), this.paidAt);
  }

  refund(): Order {
    return this.moveTo(this.state.refund(), this.paidAt);
  }

  /**
   * Prototype: o comanda noua, in starea NEW, cu aceeasi adresa, metode, pret si linii ca aceasta, dar fara nimic din
   * identitatea sau istoricul ei (alt id, alta data de creare, nepatita, fara `paidAt`). Liniile sunt copiate in profunzime:
   * modificarea clonei nu poate afecta originalul. Nu stie nimic despre structura interna a comenzii cine o cloneaza.
   */
  clone(newId: string, createdAt: Date): Order {
    return new Order(
      { ...this, id: newId, items: this.items.map((item) => item.copy()), createdAt },
      new NewState(),
      null,
    );
  }

  /** Aplica tranzitia care duce la `target` (ex. cererea unui admin); arunca daca nu e permisa din starea curenta. */
  transitionTo(target: OrderStatus, at: Date = new Date()): Order {
    return TRANSITIONS[target](this, at);
  }

  private moveTo(state: OrderState, paidAt: Date | null): Order {
    return new Order(this, state, paidAt);
  }

  private static assertInvariants(props: OrderProps): void {
    if (props.items.length === 0) {
      throw new DomainError('Comanda trebuie sa contina cel putin un articol', 'INVALID_ORDER');
    }
    if (props.items.length > MAX_ORDER_LINES) {
      throw new DomainError(
        `Comanda poate avea cel mult ${MAX_ORDER_LINES} de articole diferite`,
        'INVALID_ORDER',
      );
    }
    const seen = new Set<string>();
    for (const item of props.items) {
      if (seen.has(item.itemId)) {
        throw new DomainError(`Articol duplicat in comanda: ${item.itemId}`, 'INVALID_ORDER');
      }
      seen.add(item.itemId);
      if (item.unitPrice.currency !== props.price.total.currency) {
        throw new DomainError('Toate articolele trebuie sa aiba moneda totalului', 'INVALID_ORDER');
      }
    }
    // Subtotalul trebuie sa fie chiar suma liniilor (sumele sunt in cenți, deci aritmetica e exacta).
    const linesSum = props.items.reduce((sum, item) => sum + item.lineTotal().amount, 0);
    if (linesSum !== props.price.subtotal.amount) {
      throw new DomainError('Subtotalul nu corespunde liniilor comenzii', 'INVALID_ORDER');
    }
  }
}
