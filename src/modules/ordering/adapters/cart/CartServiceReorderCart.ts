import type { CartUseCases } from '../../../cart/ports/in/CartUseCases';
import type { ConsumedCartLine } from '../../ports/out/OrderPlacement';
import type { ReorderCart, ReorderedCart } from '../../ports/out/ReorderCart';

/** Anti-corruption layer: re-comanda isi construieste cosul prin portul de intrare al modulului `cart`. */
export class CartServiceReorderCart implements ReorderCart {
  constructor(private readonly carts: CartUseCases) {}

  async replace(
    userId: string,
    lines: readonly ConsumedCartLine[],
    options: { overwrite: boolean },
  ): Promise<ReorderedCart> {
    const cart = await this.carts.replaceItems(userId, lines, options);
    return { itemCount: cart.itemCount, total: cart.total };
  }
}
