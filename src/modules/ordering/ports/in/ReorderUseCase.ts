import type { Money, Principal } from '../../../../shared';
import type { ReorderedCart } from '../out/ReorderCart';

/**
 * Ce s-a intamplat cu o linie a comenzii vechi:
 *  - `AVAILABLE`: intreaga cantitate e in stoc;
 *  - `REDUCED`: stocul acopera doar o parte (`addedQuantity` < `requestedQuantity`);
 *  - `UNAVAILABLE`: produsul a disparut din catalog sau stocul e 0 (linia nu intra in cos).
 */
export type ReorderAvailability = 'AVAILABLE' | 'REDUCED' | 'UNAVAILABLE';

export interface ReorderLineReport {
  readonly itemId: string;
  readonly name: string;
  readonly availability: ReorderAvailability;
  /** Doar la `UNAVAILABLE`. */
  readonly reason: 'NOT_FOUND' | 'OUT_OF_STOCK' | null;
  readonly requestedQuantity: number;
  readonly addedQuantity: number;
  /** Pretul din comanda veche. */
  readonly previousUnitPrice: Money;
  /** Pretul de acum din catalog; `null` daca produsul nu mai exista. */
  readonly currentUnitPrice: Money | null;
  readonly priceChanged: boolean;
}

export interface ReorderResult {
  readonly sourceOrderId: string;
  /** `false` daca nicio linie nu mai e disponibila (cosul existent ramane neatins). */
  readonly cartCreated: boolean;
  readonly cart: ReorderedCart | null;
  readonly lines: readonly ReorderLineReport[];
}

/** Port de intrare: re-comanda (FR11), adica un cos nou cu liniile unei comenzi anterioare, la preturile si stocul de acum. */
export interface ReorderUseCase {
  /**
   * Doar proprietarul comenzii (altfel `NotFoundError`). Un cos curent nenul da `ConflictError(CART_NOT_EMPTY)`
   * daca `overwrite` nu e true. Nu plaseaza nicio comanda: clientul trece apoi prin checkout.
   */
  reorder(
    principal: Principal,
    orderId: string,
    options: { overwrite: boolean },
  ): Promise<ReorderResult>;
}
