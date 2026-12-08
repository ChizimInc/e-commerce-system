import { ConflictError, DomainError, type Money } from '../../../shared';
import type { CatalogItem, StockRequirement } from './CatalogItem';
import { optionalText, requireIntegerInRange, requireText } from './validation';

export const MAX_PRICE_CENTS = 1_000_000_000;
export const MAX_STOCK = 1_000_000;

/** Ajustarea stocului ar scoate valoarea din intervalul permis (folosita de ambele adaptoare de persistenta). */
export function stockOutOfRange(current: number, delta: number): ConflictError {
  return new ConflictError(
    `Stocul nu poate iesi din intervalul 0..${MAX_STOCK} (acum ${current}, ajustare ${delta})`,
    'STOCK_OUT_OF_RANGE',
  );
}

export interface ProductProps {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly price: Money;
  readonly stock: number;
  readonly categoryId: string | null;
  /** Un produs dezactivat nu se mai vinde si nu apare in catalogul public (implicit `true`). */
  readonly active?: boolean | undefined;
}

/** Campurile modificabile ale unui produs; `undefined` = ramane neschimbat. */
export type ProductChanges = {
  readonly [K in keyof Omit<ProductProps, 'id'>]?: ProductProps[K] | undefined;
};

// Pattern: Composite (Structural) – frunza: Product implementeaza CatalogItem, la fel ca Bundle (compusul)
export class Product implements CatalogItem {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly price: Money;
  readonly stock: number;
  readonly categoryId: string | null;
  readonly active: boolean;

  private constructor(props: ProductProps) {
    this.id = props.id;
    this.name = props.name;
    this.description = props.description;
    this.price = props.price;
    this.stock = props.stock;
    this.categoryId = props.categoryId;
    this.active = props.active ?? true;
  }

  /** Singura cale de a construi un produs: valideaza invariantii (nume, pret >= 0, stoc >= 0). */
  static create(props: ProductProps): Product {
    if (props.price.isNegative()) {
      throw new DomainError('Pretul nu poate fi negativ', 'VALIDATION_ERROR');
    }
    if (props.price.amount > MAX_PRICE_CENTS) {
      throw new DomainError('Pretul depaseste maximul permis', 'VALIDATION_ERROR');
    }
    return new Product({
      id: props.id,
      name: requireText(props.name, 'Numele produsului', 200),
      description: optionalText(props.description, 'Descrierea produsului', 2000),
      price: props.price,
      stock: requireIntegerInRange(props.stock, 'Stocul', 0, MAX_STOCK),
      categoryId: props.categoryId,
      active: props.active ?? true,
    });
  }

  getPrice(): Money {
    return this.price;
  }

  /** Un produs dezactivat nu are stoc de vandut (si trage la 0 si pachetele care il contin, prin Composite). */
  availableStock(): number {
    return this.active ? this.stock : 0;
  }

  stockRequirements(): StockRequirement[] {
    return [{ productId: this.id, quantity: 1 }];
  }

  /** Produsele sunt imutabile: o modificare intoarce o copie validata. */
  withChanges(changes: ProductChanges): Product {
    return Product.create({
      id: this.id,
      name: changes.name ?? this.name,
      description: changes.description ?? this.description,
      price: changes.price ?? this.price,
      stock: changes.stock ?? this.stock,
      categoryId: changes.categoryId === undefined ? this.categoryId : changes.categoryId,
      active: changes.active ?? this.active,
    });
  }
}
