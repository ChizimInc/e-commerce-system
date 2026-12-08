import type { ProductMaintenance } from '../../../catalog/ports/in/ProductMaintenance';
import type { ProductAdministration } from '../../ports/out/ProductAdministration';

/** Anti-corruption layer: `admin` modifica produse doar prin portul de intrare `ProductMaintenance` al modulului `catalog`. */
export class CatalogProductAdministration implements ProductAdministration {
  constructor(private readonly products: ProductMaintenance) {}

  changePrice(
    productId: string,
    amount: number,
    options?: { expectedAmount?: number },
  ): ReturnType<ProductAdministration['changePrice']> {
    return this.products.changePrice(productId, amount, options);
  }

  adjustStock(productId: string, delta: number): ReturnType<ProductAdministration['adjustStock']> {
    return this.products.adjustStock(productId, delta);
  }

  setActive(
    productId: string,
    active: boolean,
    options?: { expectedActive?: boolean },
  ): ReturnType<ProductAdministration['setActive']> {
    return this.products.setActive(productId, active, options);
  }
}
