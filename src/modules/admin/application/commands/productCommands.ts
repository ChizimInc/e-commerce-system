import { ConflictError } from '../../../../shared';
import {
  CorruptCommandHistoryError,
  type AdminCommand,
  type CommandOutcome,
  type JsonObject,
} from '../../domain/AdminCommand';
import type { ProductAdministration } from '../../ports/out/ProductAdministration';

/** Valoare numerica / booleana din starea salvata in istoric; o stare corupta e o eroare, nu un `undefined` ignorat. */
export function numberIn(state: JsonObject, key: string): number {
  const value = state[key];
  if (typeof value !== 'number') throw corrupt(key);
  return value;
}

export function booleanIn(state: JsonObject, key: string): boolean {
  const value = state[key];
  if (typeof value !== 'boolean') throw corrupt(key);
  return value;
}

function corrupt(key: string): CorruptCommandHistoryError {
  return new CorruptCommandHistoryError(`Starea de anulare din istoric nu are campul "${key}"`);
}

/** O anulare refuzata fiindca starea s-a schimbat dupa comanda: nu calcam peste modificarea mai noua. */
function undoConflict(error: unknown, what: string): unknown {
  if (
    error instanceof ConflictError &&
    ['PRODUCT_CHANGED', 'STOCK_OUT_OF_RANGE'].includes(error.code)
  ) {
    return new ConflictError(
      `Nu se poate anula: ${what} a fost modificat dupa aceasta comanda (${error.message})`,
      'UNDO_CONFLICT',
    );
  }
  return error;
}

// Pattern: Command (Behavioral) – comanda concreta: schimbarea pretului, anulabila (undo readuce pretul vechi, doar daca nu s-a mai schimbat)
export class ChangeProductPriceCommand implements AdminCommand {
  readonly type = 'CHANGE_PRODUCT_PRICE';
  readonly reversible = true;

  constructor(
    private readonly products: ProductAdministration,
    private readonly productId: string,
    private readonly amount: number,
  ) {}

  params(): JsonObject {
    return { productId: this.productId, amount: this.amount };
  }

  async execute(): Promise<CommandOutcome> {
    const change = await this.products.changePrice(this.productId, this.amount);
    return {
      result: {
        productId: change.productId,
        currency: change.currency,
        previousAmount: change.previousAmount,
        amount: change.amount,
      },
      undoState: { previousAmount: change.previousAmount, amount: change.amount },
    };
  }

  async undo(undoState: JsonObject): Promise<JsonObject> {
    try {
      const change = await this.products.changePrice(
        this.productId,
        numberIn(undoState, 'previousAmount'),
        {
          expectedAmount: numberIn(undoState, 'amount'),
        },
      );
      return { productId: change.productId, restoredAmount: change.amount };
    } catch (error) {
      throw undoConflict(error, 'pretul');
    }
  }
}

// Pattern: Command (Behavioral) – comanda concreta: ajustarea stocului, anulabila (undo aplica ajustarea inversa, atomic)
export class AdjustStockCommand implements AdminCommand {
  readonly type = 'ADJUST_STOCK';
  readonly reversible = true;

  constructor(
    private readonly products: ProductAdministration,
    private readonly productId: string,
    private readonly delta: number,
  ) {}

  params(): JsonObject {
    return { productId: this.productId, delta: this.delta };
  }

  async execute(): Promise<CommandOutcome> {
    const change = await this.products.adjustStock(this.productId, this.delta);
    return {
      result: {
        productId: change.productId,
        previousStock: change.previousStock,
        stock: change.stock,
      },
      undoState: { delta: this.delta },
    };
  }

  /** Ajustarea inversa (nu "restaurarea" stocului vechi): comenzile plasate intre timp isi pastreaza efectul. */
  async undo(undoState: JsonObject): Promise<JsonObject> {
    try {
      const change = await this.products.adjustStock(this.productId, -numberIn(undoState, 'delta'));
      return { productId: change.productId, stock: change.stock };
    } catch (error) {
      throw undoConflict(error, 'stocul');
    }
  }
}

// Pattern: Command (Behavioral) – comanda concreta: activarea/dezactivarea unui produs, anulabila (undo readuce starea veche, doar daca nu s-a mai schimbat)
export class SetProductActiveCommand implements AdminCommand {
  readonly type = 'SET_PRODUCT_ACTIVE';
  readonly reversible = true;

  constructor(
    private readonly products: ProductAdministration,
    private readonly productId: string,
    private readonly active: boolean,
  ) {}

  params(): JsonObject {
    return { productId: this.productId, active: this.active };
  }

  async execute(): Promise<CommandOutcome> {
    const change = await this.products.setActive(this.productId, this.active);
    return {
      result: {
        productId: change.productId,
        previousActive: change.previousActive,
        active: change.active,
      },
      undoState: { previousActive: change.previousActive, active: change.active },
    };
  }

  async undo(undoState: JsonObject): Promise<JsonObject> {
    try {
      const change = await this.products.setActive(
        this.productId,
        booleanIn(undoState, 'previousActive'),
        {
          expectedActive: booleanIn(undoState, 'active'),
        },
      );
      return { productId: change.productId, restoredActive: change.active };
    } catch (error) {
      throw undoConflict(error, 'produsul');
    }
  }
}
