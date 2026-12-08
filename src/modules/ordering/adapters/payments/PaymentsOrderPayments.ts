import type { Principal } from '../../../../shared';
import type { PayOrderUseCase } from '../../../payments/ports/in/PaymentUseCases';
import type { OrderPayments, PaymentReceipt } from '../../ports/out/OrderPayments';

// Pattern: Adapter (Structural) – anti-corruption layer: aduce plata din `payments` (PayOrderUseCase) la portul OrderPayments al modulului `ordering`
/** Anti-corruption layer: `ordering` plateste comenzile prin portul de intrare al modulului `payments`. */
export class PaymentsOrderPayments implements OrderPayments {
  constructor(private readonly payOrder: PayOrderUseCase) {}

  async pay(principal: Principal, orderId: string): Promise<PaymentReceipt> {
    const payment = await this.payOrder.execute(principal, orderId);
    return {
      id: payment.id,
      provider: payment.provider,
      status: payment.status,
      amount: payment.amount,
    };
  }
}
