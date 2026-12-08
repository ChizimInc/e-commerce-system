import { ConflictError, Money, NotFoundError, type Logger } from '../../../shared';
import type { Product } from '../domain/Product';
import type {
  ActivationChanged,
  PriceChanged,
  ProductMaintenance,
  StockAdjusted,
} from '../ports/in/ProductMaintenance';
import type { ProductRepository } from '../ports/out/ProductRepository';

/** Modificari punctuale si atomice ale produselor (vezi `ProductMaintenance`), peste operatiile conditionate ale repository-ului. */
export class ProductMaintenanceService implements ProductMaintenance {
  constructor(
    private readonly products: ProductRepository,
    private readonly logger: Logger,
  ) {}

  async changePrice(
    productId: string,
    amount: number,
    { expectedAmount }: { expectedAmount?: number } = {},
  ): Promise<PriceChanged> {
    const product = await this.require(productId);
    if (expectedAmount !== undefined && product.price.amount !== expectedAmount) throw changed();
    const price = Money.of(amount, product.price.currency);
    product.withChanges({ price }); // valideaza (pret >= 0, sub maxim) inainte sa scrie
    this.apply(
      productId,
      await this.products.patch(productId, { price }, { price: product.price }),
    );
    this.logger.info('Pret produs schimbat', { productId });
    return {
      productId,
      currency: price.currency,
      previousAmount: product.price.amount,
      amount: price.amount,
    };
  }

  async adjustStock(productId: string, delta: number): Promise<StockAdjusted> {
    const updated = await this.products.adjustStock(productId, delta);
    if (!updated) throw new NotFoundError('Produs', productId);
    this.logger.info('Stoc produs ajustat', { productId, delta });
    return { productId, previousStock: updated.stock - delta, stock: updated.stock };
  }

  async setActive(
    productId: string,
    active: boolean,
    { expectedActive }: { expectedActive?: boolean } = {},
  ): Promise<ActivationChanged> {
    const product = await this.require(productId);
    if (expectedActive !== undefined && product.active !== expectedActive) throw changed();
    this.apply(
      productId,
      await this.products.patch(productId, { active }, { active: product.active }),
    );
    this.logger.info('Produs activat/dezactivat', { productId, active });
    return { productId, previousActive: product.active, active };
  }

  private async require(productId: string): Promise<Product> {
    const product = await this.products.findById(productId);
    if (!product) throw new NotFoundError('Produs', productId);
    return product;
  }

  private apply(productId: string, outcome: 'APPLIED' | 'NOT_FOUND' | 'MISMATCH'): void {
    if (outcome === 'NOT_FOUND') throw new NotFoundError('Produs', productId);
    if (outcome === 'MISMATCH') throw changed();
  }
}

function changed(): ConflictError {
  return new ConflictError('Produsul a fost modificat intre timp, reincearca', 'PRODUCT_CHANGED');
}
