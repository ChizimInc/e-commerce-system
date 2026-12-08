import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryProductRepository } from '../../../src/modules/catalog/adapters/persistence/InMemoryProductRepository';
import { ProductMaintenanceService } from '../../../src/modules/catalog/application/ProductMaintenanceService';
import { makeProduct } from '../../helpers/catalog-fixtures';
import { uuid } from '../../helpers/ids';
import { silentLogger } from '../../helpers/silent-logger';

const ID = uuid(1);

describe('ProductMaintenanceService (modificari punctuale si atomice)', () => {
  let products: InMemoryProductRepository;
  let service: ProductMaintenanceService;

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    await products.save(makeProduct({ id: ID, amount: 10_000, stock: 5 }));
    service = new ProductMaintenanceService(products, silentLogger);
  });

  describe('changePrice', () => {
    it('schimba pretul si raporteaza valoarea veche, fara sa atinga stocul', async () => {
      const result = await service.changePrice(ID, 7_500);

      expect(result).toEqual({
        productId: ID,
        currency: 'RON',
        previousAmount: 10_000,
        amount: 7_500,
      });
      const stored = await products.findById(ID);
      expect(stored?.price.amount).toBe(7_500);
      expect(stored?.stock).toBe(5);
    });

    it('cu expectedAmount se aplica doar daca pretul curent e cel asteptat', async () => {
      await service.changePrice(ID, 8_000);

      await expect(
        service.changePrice(ID, 9_000, { expectedAmount: 10_000 }),
      ).rejects.toMatchObject({ code: 'PRODUCT_CHANGED' });
      expect((await products.findById(ID))?.price.amount).toBe(8_000);
      await expect(
        service.changePrice(ID, 9_000, { expectedAmount: 8_000 }),
      ).resolves.toMatchObject({
        amount: 9_000,
      });
    });

    it('refuza un pret invalid fara sa scrie nimic', async () => {
      await expect(service.changePrice(ID, -1)).rejects.toThrow();
      await expect(service.changePrice(ID, 1_000_000_001)).rejects.toThrow();
      expect((await products.findById(ID))?.price.amount).toBe(10_000);
    });

    it('un produs inexistent da NOT_FOUND', async () => {
      await expect(service.changePrice(uuid(99), 100)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('adjustStock', () => {
    it('aduna ajustarea la stoc (pozitiva sau negativa) si raporteaza stocul de dinainte', async () => {
      expect(await service.adjustStock(ID, 3)).toEqual({
        productId: ID,
        previousStock: 5,
        stock: 8,
      });
      expect(await service.adjustStock(ID, -8)).toEqual({
        productId: ID,
        previousStock: 8,
        stock: 0,
      });
      expect((await products.findById(ID))?.stock).toBe(0);
    });

    it('nu lasa stocul sa iasa din interval', async () => {
      await expect(service.adjustStock(ID, -6)).rejects.toMatchObject({
        code: 'STOCK_OUT_OF_RANGE',
      });
      await expect(service.adjustStock(ID, 1_000_000)).rejects.toMatchObject({
        code: 'STOCK_OUT_OF_RANGE',
      });
      expect((await products.findById(ID))?.stock).toBe(5);
    });

    it('un produs inexistent da NOT_FOUND', async () => {
      await expect(service.adjustStock(uuid(99), 1)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('setActive', () => {
    it('dezactiveaza un produs (stoc disponibil 0) si il reactiveaza, pastrand stocul real', async () => {
      expect(await service.setActive(ID, false)).toEqual({
        productId: ID,
        previousActive: true,
        active: false,
      });
      const inactive = await products.findById(ID);
      expect(inactive?.active).toBe(false);
      expect(inactive?.availableStock()).toBe(0);

      await service.setActive(ID, true);
      const again = await products.findById(ID);
      expect(again?.active).toBe(true);
      expect(again?.availableStock()).toBe(5);
    });

    it('cu expectedActive se aplica doar daca starea curenta e cea asteptata', async () => {
      await expect(service.setActive(ID, true, { expectedActive: false })).rejects.toMatchObject({
        code: 'PRODUCT_CHANGED',
      });
      await expect(service.setActive(ID, false, { expectedActive: true })).resolves.toMatchObject({
        active: false,
      });
    });

    it('un produs inexistent da NOT_FOUND', async () => {
      await expect(service.setActive(uuid(99), false)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });
});
