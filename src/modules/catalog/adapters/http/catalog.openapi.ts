import {
  bearerSecurity,
  errorResponse,
  idPathParam,
  jsonBody,
  jsonResponse,
  queryParameters,
  ref,
  schemaOf,
  type JsonObject,
  type OpenApiFragment,
} from '../../../../infrastructure/http/openapi-helpers';
import {
  bundleResponseSchema,
  categoryResponseSchema,
  createBundleSchema,
  createCategorySchema,
  createProductSchema,
  listProductsQuerySchema,
  productPageResponseSchema,
  productResponseSchema,
  updateBundleSchema,
  updateCategorySchema,
  updateProductSchema,
} from './catalog.schemas';

const notFound = errorResponse('Resursa nu exista');
const invalid = errorResponse('Date de intrare invalide (VALIDATION_ERROR)');
const unauthorized = errorResponse('Lipseste tokenul sau este invalid (UNAUTHORIZED)');
const forbidden = errorResponse('Rolul ADMIN este necesar (FORBIDDEN)');
const conflict = errorResponse(
  'Conflict cu starea curenta (ex. categorie nevida, produs folosit intr-un pachet: PRODUCT_IN_BUNDLE, nume de categorie deja folosit, ciclu in arbore)',
);
const unprocessable = errorResponse(
  'Regula de business incalcata, verificata dupa validarea corpului (ex. o categorie nu poate fi propriul parinte)',
);

const adminResponses = { '400': invalid, '401': unauthorized, '403': forbidden };
const ADMIN_NOTE = ' Operatie rezervata rolului ADMIN: fara token 401, cu un CUSTOMER 403.';

function admin(operation: JsonObject): JsonObject {
  return { ...operation, security: bearerSecurity };
}

const categoryNodeSchema: JsonObject = {
  type: 'object',
  required: ['id', 'name', 'parentId', 'children'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    parentId: { type: 'string', format: 'uuid', nullable: true },
    children: { type: 'array', items: ref('CategoryNode') },
  },
};

export const catalogOpenApi: OpenApiFragment = {
  tags: [
    { name: 'Catalog', description: 'Produse, categorii si pachete: citire publica' },
    {
      name: 'Catalog (admin)',
      description: 'CRUD pentru produse, categorii si pachete (rol ADMIN)',
    },
  ],
  schemas: {
    Product: schemaOf(productResponseSchema),
    ProductPage: schemaOf(productPageResponseSchema),
    Category: schemaOf(categoryResponseSchema),
    CategoryNode: categoryNodeSchema,
    Bundle: schemaOf(bundleResponseSchema),
  },
  paths: {
    '/products': {
      get: {
        tags: ['Catalog'],
        summary: 'Listare, cautare si filtrare produse',
        description:
          'Cautarea (`q`) ignora diferenta intre litere mari si mici si se aplica numelui si descrierii. ' +
          'Filtrul `categoryId` include si subcategoriile. Rezultatele sunt sortate dupa nume si paginate (`limit`, `offset`). Produsele dezactivate de ADMIN nu apar. Ruta este publica.',
        parameters: queryParameters(listProductsQuerySchema),
        responses: {
          '200': jsonResponse('Pagina de produse', ref('ProductPage')),
          '400': invalid,
          '404': errorResponse('Categoria din filtru nu exista'),
        },
      },
      post: admin({
        tags: ['Catalog (admin)'],
        summary: 'Creeaza un produs',
        description:
          'Pretul e in cenți (fara TVA), stocul un numar intreg. Categoria (optionala) trebuie sa existe.' +
          ADMIN_NOTE,
        requestBody: jsonBody(createProductSchema, {
          name: 'Laptop Pro 15',
          description: 'Ultrabook cu 16 GB RAM',
          price: { amount: 399900, currency: 'RON' },
          stock: 10,
          categoryId: null,
        }),
        responses: {
          '201': jsonResponse('Produs creat', ref('Product')),
          '404': errorResponse('Categoria indicata nu exista'),
          ...adminResponses,
        },
      }),
    },
    '/products/{id}': {
      get: {
        tags: ['Catalog'],
        summary: 'Detalii produs',
        description:
          'Ruta publica. Un produs dezactivat (SET_PRODUCT_ACTIVE) raspunde 404, ca unul inexistent.',
        parameters: [idPathParam('Id-ul produsului')],
        responses: {
          '200': jsonResponse('Produsul', ref('Product')),
          '400': invalid,
          '404': notFound,
        },
      },
      patch: admin({
        tags: ['Catalog (admin)'],
        summary: 'Modifica un produs (inclusiv stocul)',
        description:
          'Actualizare partiala: se trimit doar campurile schimbate. Citeste si rescrie randul produsului, deci poate suprascrie o ajustare concurenta de stoc; pentru pret sau stoc cu istoric si undo foloseste POST /admin/commands. Moneda unui produs aflat intr-un pachet nu se poate schimba (409 PRODUCT_IN_BUNDLE).' +
          ADMIN_NOTE,
        parameters: [idPathParam('Id-ul produsului')],
        requestBody: jsonBody(updateProductSchema, { stock: 25 }),
        responses: {
          '200': jsonResponse('Produs actualizat', ref('Product')),
          '404': notFound,
          '409': conflict,
          ...adminResponses,
        },
      }),
      delete: admin({
        tags: ['Catalog (admin)'],
        summary: 'Sterge un produs (blocat daca face parte dintr-un pachet)',
        description:
          'Comenzile deja plasate isi pastreaza numele si pretul copiate. Un produs folosit intr-un pachet nu se sterge (409).' +
          ADMIN_NOTE,
        parameters: [idPathParam('Id-ul produsului')],
        responses: {
          '204': { description: 'Sters' },
          '404': notFound,
          '409': conflict,
          ...adminResponses,
        },
      }),
    },
    '/categories': {
      get: {
        tags: ['Catalog'],
        summary: 'Arborele de categorii',
        description:
          'Categoriile ierarhice (o categorie poate avea subcategorii, la orice adancime), intoarse ca arbore. Ruta este publica, fara paginare.',
        responses: {
          '200': jsonResponse('Categoriile radacina, cu subcategoriile imbricate', {
            type: 'object',
            properties: { items: { type: 'array', items: ref('CategoryNode') } },
          }),
        },
      },
      post: admin({
        tags: ['Catalog (admin)'],
        summary: 'Creeaza o categorie (optional sub o categorie parinte)',
        description: 'Numele trebuie sa fie unic pe nivelul parintelui (altfel 409).' + ADMIN_NOTE,
        requestBody: jsonBody(createCategorySchema, { name: 'Laptopuri', parentId: null }),
        responses: {
          '201': jsonResponse('Categorie creata', ref('Category')),
          '404': errorResponse('Categoria parinte nu exista'),
          '409': conflict,
          ...adminResponses,
        },
      }),
    },
    '/categories/{id}': {
      patch: admin({
        tags: ['Catalog (admin)'],
        summary: 'Redenumeste sau muta o categorie (fara cicluri)',
        description:
          'O categorie nu poate fi propriul parinte (422), iar mutarea ei sub un descendent e refuzata ca ciclu (409 CATEGORY_CYCLE).' +
          ADMIN_NOTE,
        parameters: [idPathParam('Id-ul categoriei')],
        requestBody: jsonBody(updateCategorySchema, { name: 'Notebook-uri' }),
        responses: {
          '200': jsonResponse('Categorie actualizata', ref('Category')),
          '404': notFound,
          '409': conflict,
          '422': unprocessable,
          ...adminResponses,
        },
      }),
      delete: admin({
        tags: ['Catalog (admin)'],
        summary: 'Sterge o categorie goala (fara subcategorii si fara produse)',
        description:
          'O categorie care mai are subcategorii sau produse nu se sterge (409).' + ADMIN_NOTE,
        parameters: [idPathParam('Id-ul categoriei')],
        responses: {
          '204': { description: 'Stearsa' },
          '404': notFound,
          '409': conflict,
          ...adminResponses,
        },
      }),
    },
    '/bundles': {
      get: {
        tags: ['Catalog'],
        summary: 'Listare pachete (pretul se calculeaza din componente)',
        description:
          'Un pachet (Composite) e format din produse; pretul lui e suma componentelor minus reducerea pachetului, iar stocul disponibil e limitat de componenta cea mai rara. Ruta este publica, fara paginare.',
        responses: {
          '200': jsonResponse('Pachetele', {
            type: 'object',
            properties: { items: { type: 'array', items: ref('Bundle') } },
          }),
        },
      },
      post: admin({
        tags: ['Catalog (admin)'],
        summary: 'Creeaza un pachet din produse existente',
        description:
          'Toate componentele trebuie sa existe si sa aiba aceeasi moneda; reducerea e in procente.' +
          ADMIN_NOTE,
        requestBody: jsonBody(createBundleSchema, {
          name: 'Set birou',
          description: 'Mouse + tastatura',
          discountPercent: 10,
          items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1 }],
        }),
        responses: {
          '201': jsonResponse('Pachet creat', ref('Bundle')),
          '404': notFound,
          '422': errorResponse('Regula de business incalcata (ex. monede diferite)'),
          ...adminResponses,
        },
      }),
    },
    '/bundles/{id}': {
      get: {
        tags: ['Catalog'],
        summary: 'Detalii pachet',
        description: 'Ruta publica. Pretul si stocul se calculeaza din componentele curente.',
        parameters: [idPathParam('Id-ul pachetului')],
        responses: {
          '200': jsonResponse('Pachetul', ref('Bundle')),
          '400': invalid,
          '404': notFound,
        },
      },
      patch: admin({
        tags: ['Catalog (admin)'],
        summary: 'Modifica un pachet',
        description:
          'Actualizare partiala (nume, descriere, reducere, componente). Aceleasi reguli ca la creare.' +
          ADMIN_NOTE,
        parameters: [idPathParam('Id-ul pachetului')],
        requestBody: jsonBody(updateBundleSchema, { discountPercent: 15 }),
        responses: {
          '200': jsonResponse('Pachet actualizat', ref('Bundle')),
          '404': notFound,
          '422': errorResponse('Regula de business incalcata (ex. monede diferite)'),
          ...adminResponses,
        },
      }),
      delete: admin({
        tags: ['Catalog (admin)'],
        summary: 'Sterge un pachet',
        description: 'Sterge pachetul, nu si produsele din care e format.' + ADMIN_NOTE,
        parameters: [idPathParam('Id-ul pachetului')],
        responses: { '204': { description: 'Sters' }, '404': notFound, ...adminResponses },
      }),
    },
  },
};
