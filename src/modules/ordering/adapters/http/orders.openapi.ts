import {
  bearerSecurity,
  errorResponse,
  idPathParam,
  jsonBody,
  jsonResponse,
  queryParameters,
  ref,
  schemaOf,
  type OpenApiFragment,
} from '../../../../infrastructure/http/openapi-helpers';
import {
  changeOrderStatusSchema,
  listOrdersQuerySchema,
  orderPageResponseSchema,
  orderResponseSchema,
  placeOrderSchema,
  reorderResponseSchema,
  reorderSchema,
} from './orders.schemas';

const unauthorized = errorResponse('Lipseste tokenul sau este invalid (UNAUTHORIZED)');
const invalid = errorResponse('Date de intrare invalide (VALIDATION_ERROR)');

export const ordersOpenApi: OpenApiFragment = {
  tags: [
    {
      name: 'Orders',
      description:
        'Comenzi. Ciclul de viata: NEW -> PAID -> SHIPPED -> DELIVERED; NEW/PAID -> CANCELLED; PAID anulata -> REFUNDED',
    },
  ],
  schemas: {
    Order: schemaOf(orderResponseSchema),
    OrderPage: schemaOf(orderPageResponseSchema),
    Reorder: schemaOf(reorderResponseSchema),
  },
  paths: {
    '/orders': {
      post: {
        tags: ['Orders'],
        summary: 'Creeaza o comanda din cosul curent',
        description:
          'Copiaza preturile din catalog, aplica reducerea, costul livrarii (dupa metoda de livrare) si TVA configurate (total = subtotal - reducere + livrare + TVA), scade stocul si goleste cosul, intr-o singura tranzactie. Inainte de plasare ruleaza lantul de validare: stoc, adresa (tara livrabila), limita de suma, verificare anti-frauda. Comanda porneste in starea NEW.',
        security: bearerSecurity,
        requestBody: jsonBody(placeOrderSchema, {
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
          '201': jsonResponse('Comanda creata', ref('Order')),
          '400': invalid,
          '401': unauthorized,
          '404': errorResponse('Un articol din cos nu mai exista in catalog'),
          '409': errorResponse(
            'Stoc insuficient (INSUFFICIENT_STOCK) sau cosul s-a modificat intre timp (CART_CHANGED)',
          ),
          '422': errorResponse(
            'Cos gol, total prea mare, adresa invalida sau tara nelivrabila, limita de suma depasita, comanda suspecta (INVALID_ORDER / INVALID_ADDRESS / UNSUPPORTED_COUNTRY / AMOUNT_LIMIT_EXCEEDED / ORDER_FLAGGED / MONEY_CURRENCY_MISMATCH)',
          ),
          '429': errorResponse('Prea multe comenzi intr-un interval scurt (ORDER_RATE_LIMITED)'),
        },
      },
      get: {
        tags: ['Orders'],
        summary: 'Istoricul comenzilor mele (cele mai noi primele)',
        description:
          'Paginat cu `limit` si `offset`; contine doar comenzile clientului autentificat (FR12).',
        security: bearerSecurity,
        parameters: queryParameters(listOrdersQuerySchema),
        responses: {
          '200': jsonResponse('Pagina de comenzi', ref('OrderPage')),
          '400': invalid,
          '401': unauthorized,
        },
      },
    },
    '/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Detaliile unei comenzi',
        description: 'Clientul vede doar comenzile lui (altfel 404); ADMIN vede orice comanda.',
        security: bearerSecurity,
        parameters: [idPathParam('Id-ul comenzii')],
        responses: {
          '200': jsonResponse('Comanda', ref('Order')),
          '400': invalid,
          '401': unauthorized,
          '404': errorResponse('Comanda nu exista sau nu este a ta'),
        },
      },
    },
    '/orders/{id}/reorder': {
      post: {
        tags: ['Orders'],
        summary: 'Re-comanda: pune in cos liniile unei comenzi anterioare (Prototype)',
        description:
          'Cloneaza comanda anterioara si reimprospateaza fiecare linie cu pretul si stocul CURENTE din catalog (nu cele din comanda veche). Liniile fara stoc sau disparute din catalog nu intra in cos, cele cu stoc partial intra cu cantitatea disponibila, iar raspunsul le raporteaza pe toate (inclusiv schimbarile de pret). Nu plaseaza comanda: clientul continua cu POST /checkout. Un cos curent nenul da 409 CART_NOT_EMPTY, daca nu se cere `replaceCart: true`.',
        security: bearerSecurity,
        parameters: [idPathParam('Id-ul comenzii de repetat')],
        requestBody: {
          required: false,
          content: {
            'application/json': {
              schema: schemaOf(reorderSchema, 'input'),
              example: { replaceCart: false },
            },
          },
        },
        responses: {
          '200': jsonResponse('Raportul re-comenzii', ref('Reorder')),
          '400': invalid,
          '401': unauthorized,
          '404': errorResponse('Comanda nu exista sau nu este a ta'),
          '409': errorResponse('Cosul curent nu e gol (CART_NOT_EMPTY)'),
        },
      },
    },
    '/orders/{id}/status': {
      patch: {
        tags: ['Orders'],
        summary: 'Schimba statusul unei comenzi, doar fara efect real (ADMIN)',
        description:
          'Se poate seta direct doar DELIVERED (din SHIPPED) si CANCELLED (din NEW sau PAID; o comanda platita se ramburseaza si ajunge in REFUNDED, iar stocul se repune). ' +
          'PAID, SHIPPED si REFUNDED au efecte reale (banii, coletul), iar NEW nu e o tranzitie: NU se seteaza de aici (422 STATUS_CHANGE_NOT_ALLOWED); se ating doar prin plata (POST /orders/{id}/payment), expediere (POST /orders/{id}/shipment) si anulare. ' +
          'Cererea ruleaza ca o comanda de administrare si apare in istoric (GET /admin/commands), si cand e refuzata. Orice alta tranzitie invalida: 422 INVALID_ORDER_TRANSITION.',
        security: bearerSecurity,
        parameters: [idPathParam('Id-ul comenzii')],
        requestBody: jsonBody(changeOrderStatusSchema, { status: 'DELIVERED' }),
        responses: {
          '200': jsonResponse('Comanda actualizata', ref('Order')),
          '400': invalid,
          '401': unauthorized,
          '403': errorResponse('Nu esti ADMIN (FORBIDDEN)'),
          '404': errorResponse('Comanda nu exista'),
          '409': errorResponse('Comanda a fost modificata simultan (ORDER_CHANGED)'),
          '422': errorResponse(
            'Status care nu se seteaza direct (STATUS_CHANGE_NOT_ALLOWED) sau tranzitie invalida (INVALID_ORDER_TRANSITION)',
          ),
        },
      },
    },
  },
};
