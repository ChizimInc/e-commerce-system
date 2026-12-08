import type { Money } from '../../../../shared';
import type { Product } from '../../domain/Product';

export interface ProductFilter {
  /** Text cautat (fara diferenta intre litere mari/mici) in numele si descrierea produsului. */
  readonly query?: string | undefined;
  /**
   * Restrange rezultatele la aceste categorii. `undefined` = fara filtru;
   * lista goala = nicio categorie (deci niciun rezultat).
   */
  readonly categoryIds?: readonly string[] | undefined;
  /** `true`: doar produsele active (catalogul public). */
  readonly activeOnly?: boolean | undefined;
  readonly limit: number;
  readonly offset: number;
}

export interface Page<T> {
  readonly items: T[];
  /** Numarul total de rezultate, indiferent de paginare. */
  readonly total: number;
}

/** Campurile unui produs care se pot schimba punctual, fara sa rescrie restul randului (ex. stocul, care se modifica si la comenzi). */
export interface ProductPatch {
  readonly price?: Money | undefined;
  readonly active?: boolean | undefined;
}

/** Rezultatul unei modificari conditionate (compare-and-set). */
export type PatchOutcome = 'APPLIED' | 'NOT_FOUND' | 'MISMATCH';

/** Port de iesire pentru persistenta produselor (adaptoare: in-memory, Prisma, proxy cu cache). */
export interface ProductRepository {
  findById(id: string): Promise<Product | null>;
  findByIds(ids: readonly string[]): Promise<Product[]>;
  /** Rezultate sortate dupa nume, apoi dupa id (ordine stabila pentru paginare). */
  findMany(filter: ProductFilter): Promise<Page<Product>>;
  /** Insereaza sau actualizeaza (upsert). */
  save(product: Product): Promise<void>;
  /** Intoarce `false` daca produsul nu exista. */
  delete(id: string): Promise<boolean>;
  countByCategories(categoryIds: readonly string[]): Promise<number>;
  /**
   * Modifica ATOMIC doar campurile din `changes`, cu conditia ca valorile curente sa fie cele din `expected`
   * (compare-and-set): nu se pierd modificari concurente si nu se rescrie stocul. `MISMATCH` = produsul s-a schimbat
   * intre timp. Pretul cu alta moneda decat cea curenta nu se potriveste niciodata.
   */
  patch(id: string, changes: ProductPatch, expected: ProductPatch): Promise<PatchOutcome>;
  /**
   * Aduna `delta` (poate fi negativ) la stoc ATOMIC, fara sa-l scoata din [0, MAX_STOCK]
   * (altfel `ConflictError(STOCK_OUT_OF_RANGE)`). Intoarce `null` daca produsul nu exista, altfel produsul actualizat.
   */
  adjustStock(id: string, delta: number): Promise<Product | null>;
}
