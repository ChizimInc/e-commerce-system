import type { Money } from '../../../../shared';
import type { ConsumedCartLine } from './OrderPlacement';

/** Cosul rezultat, pe scurt (detaliile se citesc din `GET /cart`). */
export interface ReorderedCart {
  readonly itemCount: number;
  readonly total: Money;
}

/** Port de iesire (anti-corruption layer spre `cart`): cosul in care se pun liniile unei re-comenzi. */
export interface ReorderCart {
  /**
   * Inlocuieste cosul utilizatorului cu liniile date. Un cos curent care nu e gol se pastreaza, cu
   * `ConflictError(CART_NOT_EMPTY)`, daca `overwrite` nu e true.
   */
  replace(
    userId: string,
    lines: readonly ConsumedCartLine[],
    options: { overwrite: boolean },
  ): Promise<ReorderedCart>;
}
