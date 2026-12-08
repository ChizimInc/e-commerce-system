import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import { principalOf } from '../../../../infrastructure/http/authentication';
import type { CheckoutResult, CheckoutUseCase } from '../../ports/in/CheckoutUseCases';
import { checkoutSchema, type checkoutResponseSchema } from './checkout.schemas';
import { toOrderResponse } from './orders.routes';

export interface CheckoutRouterDependencies {
  readonly checkout: CheckoutUseCase;
  readonly requireAuth: RequestHandler;
}

export function toCheckoutResponse(result: CheckoutResult): z.infer<typeof checkoutResponseSchema> {
  return {
    outcome: result.outcome,
    order: toOrderResponse(result.order),
    steps: result.steps.map((step) => ({ ...step })),
    payment: result.payment && {
      id: result.payment.id,
      provider: result.payment.provider,
      status: result.payment.status,
      amount: result.payment.amount.toJSON(),
    },
    failure: result.failure && { ...result.failure },
  };
}

/**
 * Adaptor inbound REST pentru checkout: `POST /checkout` inlocuieste secventa manuala `POST /orders` + `POST /orders/:id/payment`.
 * 201 = comanda creata si platita; 402 = comanda creata (NEW), dar plata nu s-a facut (corpul contine comanda si motivul);
 * orice alta eroare (stoc, adresa, anti-frauda...) are formatul obisnuit si nu lasa nimic in urma.
 */
export function createCheckoutRouter({
  checkout,
  requireAuth,
}: CheckoutRouterDependencies): Router {
  const router = Router();

  router.post('/checkout', requireAuth, async (req, res) => {
    const options = checkoutSchema.parse(req.body);
    const result = await checkout.checkout(principalOf(req), options);
    res.status(result.outcome === 'PAID' ? 201 : 402).json(toCheckoutResponse(result));
  });

  return router;
}
