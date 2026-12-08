import type { Currency } from '../../../../shared';

export interface PriceChanged {
  readonly productId: string;
  readonly currency: Currency;
  readonly previousAmount: number;
  readonly amount: number;
}

export interface StockAdjusted {
  readonly productId: string;
  readonly previousStock: number;
  readonly stock: number;
}

export interface ActivationChanged {
  readonly productId: string;
  readonly previousActive: boolean;
  readonly active: boolean;
}

/**
 * Port de intrare: modificari punctuale si ATOMICE ale unui produs, pentru operatiile de administrare reversibile
 * (modulul `admin`). Spre deosebire de `CatalogAdminService.updateProduct`, nu rescriu tot randul: o schimbare de pret
 * nu poate suprascrie un stoc modificat intre timp de o comanda. Nu verifica drepturile: apelantul (invocatorul de
 * comenzi admin) raspunde de autorizare.
 */
export interface ProductMaintenance {
  /**
   * Schimba pretul (in moneda curenta a produsului). Cu `expectedAmount` se aplica doar daca pretul curent e cel asteptat
   * (altfel `ConflictError(PRODUCT_CHANGED)`), ca o anulare sa nu calce peste o modificare mai noua.
   */
  changePrice(
    productId: string,
    amount: number,
    options?: { expectedAmount?: number },
  ): Promise<PriceChanged>;
  /** Aduna `delta` (negativ = scade) la stoc, fara sa-l scoata din 0..maxim (altfel `ConflictError(STOCK_OUT_OF_RANGE)`). */
  adjustStock(productId: string, delta: number): Promise<StockAdjusted>;
  /** Activeaza / dezactiveaza produsul; `expectedActive` ca la `changePrice`. */
  setActive(
    productId: string,
    active: boolean,
    options?: { expectedActive?: boolean },
  ): Promise<ActivationChanged>;
}
