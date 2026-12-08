import { z } from 'zod';
import { moneySchema } from '../../../../infrastructure/http/common-schemas';
import { orderResponseSchema, placeOrderSchema } from './orders.schemas';

/** Corpul `POST /checkout` este cel al `POST /orders`: adresa, metoda de livrare si metoda de plata (care alege furnizorul). */
export const checkoutSchema = placeOrderSchema;

const stepSchema = z.object({
  step: z.enum(['ORDER_PLACED', 'PAYMENT']),
  status: z.enum(['SUCCEEDED', 'FAILED']),
  code: z.string().optional().describe('Doar la FAILED: codul erorii (ex. PAYMENT_DECLINED)'),
  message: z.string().optional(),
});

export const checkoutResponseSchema = z.object({
  outcome: z
    .enum(['PAID', 'PAYMENT_FAILED'])
    .describe(
      'PAID: comanda creata si platita; PAYMENT_FAILED: comanda creata (NEW), plata nereusita',
    ),
  order: orderResponseSchema,
  steps: z.array(stepSchema).describe('Rezultatul fiecarui pas, in ordine'),
  payment: z
    .object({
      id: z.uuid(),
      provider: z.string().meta({ example: 'STRIPE' }),
      status: z.string().meta({ example: 'CAPTURED' }),
      amount: moneySchema,
    })
    .nullable()
    .describe('Plata reusita; null daca plata a esuat'),
  failure: z
    .object({ code: z.string(), message: z.string() })
    .nullable()
    .describe('Motivul esecului platii; null daca plata a reusit'),
});
