import {
  bearerSecurity,
  errorResponse,
  jsonBody,
  jsonResponse,
  ref,
  schemaOf,
  type OpenApiFragment,
} from '../../../../infrastructure/http/openapi-helpers';
import { checkoutResponseSchema, checkoutSchema } from './checkout.schemas';

export const checkoutOpenApi: OpenApiFragment = {
  tags: [
    {
      name: 'Checkout',
      description:
        'Facade peste comanda si plata: o singura cerere in loc de POST /orders + POST /orders/{id}/payment',
    },
  ],
  schemas: { Checkout: schemaOf(checkoutResponseSchema) },
  paths: {
    '/checkout': {
      post: {
        tags: ['Checkout'],
        summary: 'Checkout complet: comanda din cos + plata',
        description:
          'Orchestreaza, in ordine: cosul -> lantul de validare (stoc, adresa, limita de suma, anti-frauda) -> pret (reducere, livrare, TVA) -> plasare atomica -> plata prin furnizorul ales de metoda de plata. Notificarile pornesc singure (evenimentele OrderPlaced / OrderPaid). ' +
          '201: comanda creata si platita. 402: comanda creata si ramasa NEW, dar plata a esuat (corpul are comanda, pasii si motivul; plata se poate relua prin POST /orders/{id}/payment). ' +
          'Daca nici comanda nu se poate crea, raspunsul e eroarea obisnuita de la POST /orders si nu s-a modificat nimic.',
        security: bearerSecurity,
        requestBody: jsonBody(checkoutSchema, {
          address: {
            recipientName: 'Ana Popescu',
            street: 'Str. Libertatii 10',
            city: 'Chisinau',
            postalCode: 'MD-2001',
            country: 'MD',
          },
          deliveryMethod: 'STANDARD',
          paymentMethod: 'CARD',
        }),
        responses: {
          '201': jsonResponse('Comanda creata si platita (outcome PAID)', ref('Checkout')),
          '400': errorResponse('Date de intrare invalide (VALIDATION_ERROR)'),
          '401': errorResponse('Lipseste tokenul sau este invalid (UNAUTHORIZED)'),
          '402': jsonResponse(
            'Comanda creata (NEW), plata nereusita (outcome PAYMENT_FAILED); `failure.code` spune de ce (PAYMENT_DECLINED, PAYMENT_PROVIDER_ERROR, PAYMENT_PROVIDER_TIMEOUT, AMOUNT_ABOVE_PROVIDER_LIMIT...)',
            ref('Checkout'),
          ),
          '404': errorResponse('Un articol din cos nu mai exista in catalog'),
          '409': errorResponse(
            'Stoc insuficient (INSUFFICIENT_STOCK) sau cosul s-a modificat intre timp (CART_CHANGED)',
          ),
          '422': errorResponse(
            'Cos gol, adresa invalida, tara nelivrabila, limita de suma depasita, comanda suspecta',
          ),
          '429': errorResponse('Prea multe comenzi intr-un interval scurt (ORDER_RATE_LIMITED)'),
        },
      },
    },
  },
};
