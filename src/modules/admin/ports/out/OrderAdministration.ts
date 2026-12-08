/** Starea comenzii dupa operatie; `refunded` = anularea a dus-o si in REFUNDED (plata a fost rambursata). */
export interface OrderOutcome {
  readonly orderId: string;
  readonly status: string;
  readonly refunded: boolean;
}

/** Cum vede `admin` comenzile (anti-corruption layer spre `ordering`): doar tranzitiile fara efect direct asupra banilor sau coletului. */
export interface OrderAdministration {
  /** Anuleaza comanda; efectele (rambursare, repunere de stoc, notificare) sunt ale abonatilor evenimentului. */
  cancel(orderId: string): Promise<OrderOutcome>;
  /**
   * Seteaza direct un status fara efect real propriu (DELIVERED). Pentru PAID / SHIPPED / REFUNDED / NEW comanda e refuzata
   * cu `STATUS_CHANGE_NOT_ALLOWED`: regula e a modulului `ordering`, nu se dubleaza aici.
   */
  setStatus(orderId: string, status: string): Promise<OrderOutcome>;
}
