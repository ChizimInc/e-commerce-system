import {
  bearerSecurity,
  errorResponse,
  jsonBody,
  jsonResponse,
  ref,
  schemaOf,
  type JsonObject,
  type OpenApiFragment,
} from '../../../../infrastructure/http/openapi-helpers';
import { addCartItemSchema, cartResponseSchema, updateCartItemSchema } from './cart.schemas';

const itemIdParam: JsonObject = {
  name: 'itemId',
  in: 'path',
  required: true,
  description: 'Id-ul produsului sau pachetului din cos',
  schema: { type: 'string', format: 'uuid' },
};

const common = {
  '400': errorResponse('Date de intrare invalide (VALIDATION_ERROR)'),
  '401': errorResponse('Lipseste tokenul sau este invalid (UNAUTHORIZED)'),
};

export const cartOpenApi: OpenApiFragment = {
  tags: [{ name: 'Cart', description: 'Cosul de cumparaturi al utilizatorului autentificat' }],
  schemas: { Cart: schemaOf(cartResponseSchema) },
  paths: {
    '/cart': {
      get: {
        tags: ['Cart'],
        summary: 'Cosul curent, cu total calculat',
        description:
          'Cosul utilizatorului autentificat (gol daca nu a adaugat nimic), cu liniile, pretul curent din catalog si totalul. Un articol dezactivat sau sters din catalog nu mai apare.',
        security: bearerSecurity,
        responses: { '200': jsonResponse('Cosul', ref('Cart')), '401': common['401'] },
      },
      delete: {
        tags: ['Cart'],
        summary: 'Goleste cosul',
        description:
          'Scoate toate liniile din cosul utilizatorului; nu afecteaza stocul sau comenzile.',
        security: bearerSecurity,
        responses: { '200': jsonResponse('Cosul gol', ref('Cart')), '401': common['401'] },
      },
    },
    '/cart/items': {
      post: {
        tags: ['Cart'],
        summary: 'Adauga un produs sau un pachet (aduna cantitatea daca exista deja)',
        description: 'Valideaza existenta in catalog si stocul disponibil.',
        security: bearerSecurity,
        requestBody: jsonBody(addCartItemSchema, {
          itemId: '00000000-0000-4000-8000-000000000001',
          quantity: 2,
        }),
        responses: {
          '200': jsonResponse('Cosul actualizat', ref('Cart')),
          ...common,
          '404': errorResponse('Produsul/pachetul nu exista in catalog'),
          '409': errorResponse('Stoc insuficient (INSUFFICIENT_STOCK)'),
          '422': errorResponse('Regula incalcata (ex. monede diferite in cos, cos plin)'),
        },
      },
    },
    '/cart/items/{itemId}': {
      patch: {
        tags: ['Cart'],
        summary: 'Modifica cantitatea unui articol din cos',
        description:
          'Seteaza cantitatea (nu o aduna) si valideaza din nou stocul disponibil din catalog.',
        security: bearerSecurity,
        parameters: [itemIdParam],
        requestBody: jsonBody(updateCartItemSchema, { quantity: 3 }),
        responses: {
          '200': jsonResponse('Cosul actualizat', ref('Cart')),
          ...common,
          '404': errorResponse('Articolul nu e in cos sau nu mai exista in catalog'),
          '409': errorResponse('Stoc insuficient (INSUFFICIENT_STOCK)'),
        },
      },
      delete: {
        tags: ['Cart'],
        summary: 'Sterge un articol din cos',
        description:
          'Scoate linia produsului sau pachetului din cos; restul cosului ramane neschimbat.',
        security: bearerSecurity,
        parameters: [itemIdParam],
        responses: {
          '200': jsonResponse('Cosul actualizat', ref('Cart')),
          ...common,
          '404': errorResponse('Articolul nu e in cos'),
        },
      },
    },
  },
};
