import { z } from 'zod';
import { MAX_PRICE_CENTS, MAX_STOCK } from '../../../catalog/domain/Product';
import { ORDER_STATUSES } from '../../../ordering/domain/OrderTypes';
import { COMMAND_TYPES } from '../../domain/AdminCommand';

// ---- Cereri ----

const productId = z.uuid().describe('Id-ul produsului');
const orderId = z.uuid().describe('Id-ul comenzii');

/** O cerere = tipul comenzii + parametrii ei; uniunea discriminata dupa `type` face din schema si documentatia OpenAPI. */
export const commandRequestSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('CHANGE_PRODUCT_PRICE'),
      productId,
      amount: z.int().min(0).max(MAX_PRICE_CENTS).describe('Pretul nou, in cenți'),
    })
    .strict(),
  z
    .object({
      type: z.literal('ADJUST_STOCK'),
      productId,
      delta: z
        .int()
        .min(-MAX_STOCK)
        .max(MAX_STOCK)
        .refine((delta) => delta !== 0, 'ajustarea nu poate fi 0')
        .describe('Cu cat se modifica stocul (negativ = scade)'),
    })
    .strict(),
  z.object({ type: z.literal('SET_PRODUCT_ACTIVE'), productId, active: z.boolean() }).strict(),
  z.object({ type: z.literal('CANCEL_ORDER'), orderId }).strict(),
  z
    .object({
      type: z.literal('CHANGE_ORDER_STATUS'),
      orderId,
      status: z
        .enum(ORDER_STATUSES)
        .describe(
          'Doar DELIVERED se poate seta direct; celelalte dau 422 STATUS_CHANGE_NOT_ALLOWED',
        ),
    })
    .strict(),
]);

export const listCommandsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

// ---- Raspunsuri ----

const jsonObject = z.record(z.string(), z.unknown());

export const commandRecordResponseSchema = z.object({
  id: z.uuid(),
  type: z.enum(COMMAND_TYPES),
  actorId: z.uuid().describe('Administratorul care a rulat comanda'),
  params: jsonObject.describe('Parametrii cu care a fost rulata'),
  reversible: z
    .boolean()
    .describe('false = comanda are efecte externe si refuza anularea (COMMAND_NOT_UNDOABLE)'),
  status: z
    .enum(['PENDING', 'SUCCEEDED', 'FAILED'])
    .describe('PENDING ramane doar daca procesul a cazut in timpul executiei'),
  result: jsonObject.nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  executedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  undone: z.boolean(),
  undoneAt: z.iso.datetime().nullable(),
  undoneBy: z.uuid().nullable(),
  undoResult: jsonObject.nullable(),
});

export const commandHistoryResponseSchema = z.object({
  items: z.array(commandRecordResponseSchema),
  total: z.int().describe('Numarul total de comenzi din istoric').meta({ example: 3 }),
  limit: z.int().meta({ example: 20 }),
  offset: z.int().meta({ example: 0 }),
});
