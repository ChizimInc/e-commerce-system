import type { Prisma, PrismaClient } from '../../../../infrastructure/persistence/prisma-client';
import { orConflict } from '../../../../infrastructure/persistence/prisma-errors';
import { Money } from '../../../../shared';
import { MAX_STOCK, Product, stockOutOfRange } from '../../domain/Product';
import type {
  Page,
  PatchOutcome,
  ProductFilter,
  ProductPatch,
  ProductRepository,
} from '../../ports/out/ProductRepository';

function toDomain(row: Prisma.ProductModel): Product {
  return Product.create({
    id: row.id,
    name: row.name,
    description: row.description,
    price: Money.of(row.priceAmount, row.currency),
    stock: row.stock,
    categoryId: row.categoryId,
    active: row.active,
  });
}

/** Prisma nu scapa wildcard-urile LIKE: le scapam noi, ca "100%" sa fie cautat literal. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

function toRow(product: Product): Prisma.ProductUncheckedCreateInput {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    priceAmount: product.price.amount,
    currency: product.price.currency,
    stock: product.stock,
    categoryId: product.categoryId,
    active: product.active,
  };
}

/** Adaptor Prisma/PostgreSQL pentru `ProductRepository`. */
export class PrismaProductRepository implements ProductRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<Product | null> {
    const row = await this.prisma.product.findUnique({ where: { id } });
    return row ? toDomain(row) : null;
  }

  async findByIds(ids: readonly string[]): Promise<Product[]> {
    const rows = await this.prisma.product.findMany({ where: { id: { in: [...ids] } } });
    return rows.map(toDomain);
  }

  async findMany(filter: ProductFilter): Promise<Page<Product>> {
    const conditions: Prisma.ProductWhereInput[] = [];
    if (filter.query) {
      const text = escapeLike(filter.query);
      conditions.push({
        OR: [
          { name: { contains: text, mode: 'insensitive' } },
          { description: { contains: text, mode: 'insensitive' } },
        ],
      });
    }
    if (filter.activeOnly) conditions.push({ active: true });
    if (filter.categoryIds) {
      conditions.push({ categoryId: { in: [...filter.categoryIds] } });
    }
    const where: Prisma.ProductWhereInput = { AND: conditions };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: filter.offset,
        take: filter.limit,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { items: rows.map(toDomain), total };
  }

  async save(product: Product): Promise<void> {
    const data = toRow(product);
    await orConflict(
      () => this.prisma.product.upsert({ where: { id: product.id }, create: data, update: data }),
      'Categoria produsului nu mai exista sau a fost modificata simultan',
    );
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await orConflict(
      () => this.prisma.product.deleteMany({ where: { id } }),
      'Produsul este folosit intr-un pachet si nu poate fi sters',
      'PRODUCT_IN_BUNDLE',
    );
    return count > 0;
  }

  countByCategories(categoryIds: readonly string[]): Promise<number> {
    return this.prisma.product.count({ where: { categoryId: { in: [...categoryIds] } } });
  }

  async patch(id: string, changes: ProductPatch, expected: ProductPatch): Promise<PatchOutcome> {
    // Un singur UPDATE conditionat: se aplica doar daca produsul inca are valorile asteptate; restul coloanelor (stocul) nu se ating.
    const { count } = await this.prisma.product.updateMany({
      where: {
        id,
        ...(expected.price && {
          priceAmount: expected.price.amount,
          currency: expected.price.currency,
        }),
        ...(expected.active !== undefined && { active: expected.active }),
      },
      data: {
        ...(changes.price && {
          priceAmount: changes.price.amount,
          currency: changes.price.currency,
        }),
        ...(changes.active !== undefined && { active: changes.active }),
      },
    });
    if (count > 0) return 'APPLIED';
    return (await this.prisma.product.count({ where: { id } })) > 0 ? 'MISMATCH' : 'NOT_FOUND';
  }

  async adjustStock(id: string, delta: number): Promise<Product | null> {
    // Conditia e in UPDATE: stocul ramane in [0, MAX_STOCK] si la ajustari concurente cu comenzile.
    // Un UPDATE ... RETURNING: stocul raportat e exact cel produs de aceasta ajustare, chiar daca o comanda il schimba imediat dupa.
    const updated = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE products SET stock = stock + ${delta}
      WHERE id = ${id}::uuid AND stock >= ${Math.max(0, -delta)} AND stock <= ${MAX_STOCK - Math.max(0, delta)}
      RETURNING id`;
    const row = await this.prisma.product.findUnique({ where: { id } });
    if (!row) return null;
    if (updated.length === 0) throw stockOutOfRange(row.stock, delta);
    return toDomain(row);
  }
}
