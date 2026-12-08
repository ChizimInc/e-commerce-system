/** Cum vede `admin` produsele: modificari punctuale si atomice (anti-corruption layer spre `catalog`). */
export interface ProductAdministration {
  /** Schimba pretul (in moneda curenta); cu `expectedAmount` doar daca pretul curent e cel asteptat (altfel `PRODUCT_CHANGED`). */
  changePrice(
    productId: string,
    amount: number,
    options?: { expectedAmount?: number },
  ): Promise<{ productId: string; currency: string; previousAmount: number; amount: number }>;
  /** Aduna `delta` la stoc, in 0..maxim (altfel `STOCK_OUT_OF_RANGE`). */
  adjustStock(
    productId: string,
    delta: number,
  ): Promise<{ productId: string; previousStock: number; stock: number }>;
  setActive(
    productId: string,
    active: boolean,
    options?: { expectedActive?: boolean },
  ): Promise<{ productId: string; previousActive: boolean; active: boolean }>;
}
