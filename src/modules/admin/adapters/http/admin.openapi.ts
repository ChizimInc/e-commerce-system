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
  commandHistoryResponseSchema,
  commandRecordResponseSchema,
  commandRequestSchema,
  listCommandsQuerySchema,
} from './admin.schemas';

const unauthorized = errorResponse('Lipseste tokenul sau este invalid (UNAUTHORIZED)');
const forbidden = errorResponse('Nu esti ADMIN (FORBIDDEN)');
const invalid = errorResponse('Date de intrare invalide (VALIDATION_ERROR)');

export const adminOpenApi: OpenApiFragment = {
  tags: [
    {
      name: 'Admin',
      description:
        'Operatii de administrare ca obiecte-comanda (Command), cu istoric auditabil (cine, ce, cand, parametri, rezultat, anulata sau nu). ' +
        'Anulabile (undo sigur, conditionat): CHANGE_PRODUCT_PRICE, ADJUST_STOCK, SET_PRODUCT_ACTIVE. ' +
        'NEANULABILE, prin decizie: CANCEL_ORDER si CHANGE_ORDER_STATUS au efecte externe (rambursare, repunere de stoc, notificare), iar anularea lor e refuzata cu 409 COMMAND_NOT_UNDOABLE. ' +
        'Statusurile PAID, SHIPPED si REFUNDED nu se pot seta de aici: se ating doar prin plata, expediere si anulare.',
    },
  ],
  schemas: {
    AdminCommand: schemaOf(commandRecordResponseSchema),
    AdminCommandHistory: schemaOf(commandHistoryResponseSchema),
  },
  paths: {
    '/admin/commands': {
      post: {
        tags: ['Admin'],
        summary: 'Executa o comanda de administrare',
        description:
          'Comanda e inregistrata in istoric (PENDING) inainte de executie si inchisa dupa ea. La esec, raspunsul e eroarea de domeniu, iar istoricul pastreaza incercarea ca FAILED.',
        security: bearerSecurity,
        requestBody: jsonBody(commandRequestSchema, {
          type: 'CHANGE_PRODUCT_PRICE',
          productId: '00000000-0000-4000-8000-000000000001',
          amount: 4999,
        }),
        responses: {
          '201': jsonResponse('Comanda executata (si inregistrata)', ref('AdminCommand')),
          '400': invalid,
          '401': unauthorized,
          '403': forbidden,
          '404': errorResponse('Produsul sau comanda nu exista'),
          '409': errorResponse(
            'Stoc in afara limitelor (STOCK_OUT_OF_RANGE), comanda modificata simultan etc.',
          ),
          '422': errorResponse(
            'Tranzitie invalida (INVALID_ORDER_TRANSITION) sau status care nu se seteaza direct (STATUS_CHANGE_NOT_ALLOWED)',
          ),
        },
      },
      get: {
        tags: ['Admin'],
        summary: 'Istoricul comenzilor de administrare (cele mai noi primele)',
        description:
          'Jurnalul auditabil global (cine, ce, cand, parametri, rezultat, anulata sau nu), paginat cu `limit` si `offset`; fara filtre.',
        security: bearerSecurity,
        parameters: queryParameters(listCommandsQuerySchema),
        responses: {
          '200': jsonResponse('Pagina de istoric', ref('AdminCommandHistory')),
          '400': invalid,
          '401': unauthorized,
          '403': forbidden,
        },
      },
    },
    '/admin/commands/undo-last': {
      post: {
        tags: ['Admin'],
        summary: 'Anuleaza ultima comanda anulabila',
        description:
          'Sare peste comenzile neanulabile, esuate sau deja anulate. 409 NOTHING_TO_UNDO daca nu exista niciuna; 409 UNDO_CONFLICT daca starea s-a schimbat dupa comanda (comanda ramane anulabila).',
        security: bearerSecurity,
        responses: {
          '200': jsonResponse('Comanda anulata', ref('AdminCommand')),
          '401': unauthorized,
          '403': forbidden,
          '409': errorResponse('NOTHING_TO_UNDO sau UNDO_CONFLICT'),
        },
      },
    },
    '/admin/commands/{id}/undo': {
      post: {
        tags: ['Admin'],
        summary: 'Anuleaza o comanda din istoric',
        description:
          'Doar o comanda reusita, anulabila si inca neanulata. Refuzuri (409): COMMAND_NOT_UNDOABLE (efecte externe), COMMAND_NOT_SUCCEEDED, COMMAND_ALREADY_UNDONE, UNDO_CONFLICT (starea s-a schimbat intre timp).',
        security: bearerSecurity,
        parameters: [idPathParam('Id-ul comenzii din istoric')],
        responses: {
          '200': jsonResponse('Comanda anulata', ref('AdminCommand')),
          '400': invalid,
          '401': unauthorized,
          '403': forbidden,
          '404': errorResponse('Comanda nu exista in istoric'),
          '409': errorResponse(
            'COMMAND_NOT_UNDOABLE, COMMAND_NOT_SUCCEEDED, COMMAND_ALREADY_UNDONE sau UNDO_CONFLICT',
          ),
        },
      },
    },
  },
};
