import type { Money, Principal } from '../../../../shared';

/** Ce stie `ordering` despre o plata: destul ca sa o arate clientului (fara id-uri interne ale furnizorului). */
export interface PaymentReceipt {
  readonly id: string;
  readonly provider: string;
  readonly status: string;
  readonly amount: Money;
}

/**
 * Port de iesire (anti-corruption layer spre `payments`): plata unei comenzi proprii. Esecul (card refuzat,
 * furnizor cazut, timeout) se arunca ca eroare de domeniu; adaptorul nu decide ce se intampla cu comanda.
 */
export interface OrderPayments {
  /** Plateste comanda prin furnizorul ales de metoda ei de plata; comanda trece in PAID. */
  pay(principal: Principal, orderId: string): Promise<PaymentReceipt>;
}
