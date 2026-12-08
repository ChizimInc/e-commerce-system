import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { ApiClient, UnexpectedResponseError, field } from './lib/api-client';

/**
 * Smoke test pe sistemul real: parcurge prin HTTP fluxul complet al aplicatiei PORNITE (PostgreSQL,
 * mock-urile de plata si curier, notificari), afiseaza PASS/FAIL pe fiecare pas si iese cu cod != 0 la
 * primul esec (pasii urmatori depind de cei dinainte, deci se marcheaza SKIP).
 *
 *   npm run smoke                       # aplicatia pe http://localhost:$PORT (implicit 3000)
 *   SMOKE_BASE_URL=http://host:3000 npm run smoke
 *
 * Cere un cont ADMIN (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD, ca la `npm run db:seed`). Restul datelor
 * (client, categorie, produs) le creeaza singur, cu nume unice, si le sterge la sfarsit; comenzile
 * create raman in baza de date (nu exista stergere de comenzi in API).
 *
 * Coduri de iesire: 0 = toti pasii PASS; 1 = un pas a esuat; 2 = configurare lipsa.
 */

const PORT = process.env['PORT'] ?? '3000';
const BASE_URL = (process.env['SMOKE_BASE_URL'] ?? `http://localhost:${PORT}`).replace(/\/+$/, '');
const RUN_ID = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;

const ADDRESS = {
  recipientName: 'Client Smoke',
  street: 'Str. Testului 1',
  city: 'București',
  postalCode: '010101',
  country: 'RO',
};

/** Un pas a esuat o verificare (mesajul spune ce s-a asteptat si ce s-a primit). */
class CheckFailed extends Error {}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

function equal<T>(actual: T, expected: T, what: string): void {
  if (actual !== expected) {
    throw new CheckFailed(
      `${what}: asteptat ${JSON.stringify(expected)}, primit ${JSON.stringify(actual)}`,
    );
  }
}

interface Step {
  readonly name: string;
  readonly run: () => Promise<string | void>;
}

const api = new ApiClient(BASE_URL);

/** Starea partajata intre pasi (ce a creat un pas, folosesc urmatorii). */
const state = {
  customerEmail: `smoke-${RUN_ID}@example.com`,
  customerPassword: randomBytes(12).toString('hex'),
  customerToken: '',
  adminToken: '',
  categoryId: '',
  productId: '',
  productName: `Produs smoke ${RUN_ID}`,
  order1: '',
  order2: '',
  order3: '',
  commandId: '',
  cleaned: false,
};

const PRICE_CENTS = 10_000;
const INITIAL_STOCK = 10;

const asCustomer = () => ({ token: state.customerToken });
const asAdmin = () => ({ token: state.adminToken });

async function stockOfProduct(): Promise<number> {
  const response = await api.expect(200, 'GET', `/products/${state.productId}`);
  return field<number>(response.body, 'stock');
}

async function orderStatus(orderId: string): Promise<string> {
  const response = await api.expect(200, 'GET', `/orders/${orderId}`, asCustomer());
  return field<string>(response.body, 'status');
}

async function addToCart(quantity: number): Promise<void> {
  await api.expect(200, 'POST', '/cart/items', {
    ...asCustomer(),
    body: { itemId: state.productId, quantity },
  });
}

async function checkout(): Promise<{ orderId: string; body: unknown }> {
  const response = await api.expect(201, 'POST', '/checkout', {
    ...asCustomer(),
    body: { address: ADDRESS, deliveryMethod: 'STANDARD', paymentMethod: 'CARD' },
  });
  equal(field<string>(response.body, 'outcome'), 'PAID', 'checkout.outcome');
  return { orderId: field<string>(response.body, 'order', 'id'), body: response.body };
}

async function notificationsOf(orderId: string): Promise<string[]> {
  const response = await api.expect(200, 'GET', '/notifications?limit=100', asCustomer());
  return field<{ orderId: string | null; subject: string | null; body: string }[]>(
    response.body,
    'items',
  )
    .filter((notification) => notification.orderId === orderId)
    .map((notification) => notification.subject ?? notification.body);
}

async function cleanup(): Promise<void> {
  if (state.cleaned || !state.adminToken) return;
  state.cleaned = true;
  if (state.productId) await api.call('DELETE', `/products/${state.productId}`, asAdmin());
  if (state.categoryId) await api.call('DELETE', `/categories/${state.categoryId}`, asAdmin());
}

const steps: readonly Step[] = [
  {
    name: 'Health: aplicatia si PostgreSQL raspund',
    run: async () => {
      const response = await api.expect(200, 'GET', '/health');
      equal(field<string>(response.body, 'checks', 'database'), 'up', 'checks.database');
    },
  },
  {
    name: 'Swagger UI servit la /docs',
    run: async () => {
      const response = await api.call('GET', '/docs/');
      equal(response.status, 200, 'GET /docs/');
      check(String(response.body).includes('swagger'), 'pagina /docs nu contine Swagger UI');
    },
  },
  {
    name: 'Client: inregistrare',
    run: async () => {
      const response = await api.expect(201, 'POST', '/auth/register', {
        body: { email: state.customerEmail, password: state.customerPassword },
      });
      equal(field<string>(response.body, 'role'), 'CUSTOMER', 'role');
    },
  },
  {
    name: 'Client: login (JWT) si profil',
    run: async () => {
      const login = await api.expect(200, 'POST', '/auth/login', {
        body: { email: state.customerEmail, password: state.customerPassword },
      });
      state.customerToken = field<string>(login.body, 'accessToken');
      const me = await api.expect(200, 'GET', '/auth/me', asCustomer());
      equal(field<string>(me.body, 'email'), state.customerEmail, 'email');
    },
  },
  {
    name: 'Securitate: fara token 401, CUSTOMER pe ruta ADMIN 403',
    run: async () => {
      await api.expect(401, 'GET', '/orders');
      const forbidden = await api.expect(403, 'POST', '/products', {
        ...asCustomer(),
        body: {},
      });
      equal(field<string>(forbidden.body, 'error', 'code'), 'FORBIDDEN', 'error.code');
    },
  },
  {
    name: 'Admin: login',
    run: async () => {
      const email = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@example.com';
      const password = process.env['SEED_ADMIN_PASSWORD'] ?? '';
      const login = await api.expect(200, 'POST', '/auth/login', { body: { email, password } });
      state.adminToken = field<string>(login.body, 'accessToken');
      const me = await api.expect(200, 'GET', '/auth/me', asAdmin());
      equal(field<string>(me.body, 'role'), 'ADMIN', 'role');
    },
  },
  {
    name: 'Admin: creeaza categorie si produs (stoc 10, pret 100.00)',
    run: async () => {
      const category = await api.expect(201, 'POST', '/categories', {
        ...asAdmin(),
        body: { name: `Categorie smoke ${RUN_ID}` },
      });
      state.categoryId = field<string>(category.body, 'id');
      const product = await api.expect(201, 'POST', '/products', {
        ...asAdmin(),
        body: {
          name: state.productName,
          description: 'Creat de smoke test',
          price: { amount: PRICE_CENTS, currency: 'RON' },
          stock: INITIAL_STOCK,
          categoryId: state.categoryId,
        },
      });
      state.productId = field<string>(product.body, 'id');
    },
  },
  {
    name: 'Catalog: cautare, detalii produs, arbore de categorii',
    run: async () => {
      const search = await api.expect(
        200,
        'GET',
        `/products?q=${encodeURIComponent(state.productName)}&categoryId=${state.categoryId}`,
      );
      equal(field<number>(search.body, 'total'), 1, 'rezultate cautare');
      const detail = await api.expect(200, 'GET', `/products/${state.productId}`);
      equal(field<number>(detail.body, 'price', 'amount'), PRICE_CENTS, 'pret');
      const categories = await api.expect(200, 'GET', '/categories');
      check(
        JSON.stringify(categories.body).includes(state.categoryId),
        'categoria creata lipseste din arbore',
      );
    },
  },
  {
    name: 'Cos: adauga 2 bucati, modifica la 1, total corect',
    run: async () => {
      await addToCart(2);
      const cart = await api.expect(200, 'GET', '/cart', asCustomer());
      equal(field<number>(cart.body, 'total', 'amount'), 2 * PRICE_CENTS, 'total cos');
      const changed = await api.expect(200, 'PATCH', `/cart/items/${state.productId}`, {
        ...asCustomer(),
        body: { quantity: 1 },
      });
      equal(field<number>(changed.body, 'itemCount'), 1, 'itemCount');
    },
  },
  {
    name: 'Livrare: cotatie pentru cosul curent (3 metode)',
    run: async () => {
      const quote = await api.expect(200, 'GET', '/shipping/quote', asCustomer());
      equal(field<unknown[]>(quote.body, 'options').length, 3, 'metode de livrare');
    },
  },
  {
    name: 'Checkout #1: comanda creata si platita cu cardul (PAID), stoc 10 -> 9',
    run: async () => {
      const { orderId, body } = await checkout();
      state.order1 = orderId;
      const total = field<number>(body, 'order', 'total', 'amount');
      const parts =
        field<number>(body, 'order', 'subtotal', 'amount') -
        field<number>(body, 'order', 'discount', 'amount') +
        field<number>(body, 'order', 'shipping', 'amount') +
        field<number>(body, 'order', 'vat', 'amount');
      equal(total, parts, 'total = subtotal - reducere + livrare + TVA');
      equal(await orderStatus(orderId), 'PAID', 'status comanda');
      equal(await stockOfProduct(), INITIAL_STOCK - 1, 'stoc');
    },
  },
  {
    name: 'Plata: CAPTURED, suma egala cu totalul comenzii',
    run: async () => {
      const payment = await api.expect(200, 'GET', `/orders/${state.order1}/payment`, asCustomer());
      equal(field<string>(payment.body, 'status'), 'CAPTURED', 'status plata');
      const order = await api.expect(200, 'GET', `/orders/${state.order1}`, asCustomer());
      equal(
        field<number>(payment.body, 'amount', 'amount'),
        field<number>(order.body, 'total', 'amount'),
        'suma platita',
      );
      await api.expect(409, 'POST', `/orders/${state.order1}/payment`, asCustomer());
    },
  },
  {
    name: 'Admin: expediaza comanda (SHIPPED); a doua expediere 409',
    run: async () => {
      await api.expect(403, 'POST', `/orders/${state.order1}/shipment`, asCustomer());
      const shipment = await api.expect(201, 'POST', `/orders/${state.order1}/shipment`, asAdmin());
      equal(field<string>(shipment.body, 'status'), 'CREATED', 'status livrare');
      equal(await orderStatus(state.order1), 'SHIPPED', 'status comanda');
      await api.expect(409, 'POST', `/orders/${state.order1}/shipment`, asAdmin());
    },
  },
  {
    name: 'Admin: PATCH nu poate falsifica PAID (422), apoi marcheaza DELIVERED',
    run: async () => {
      const refused = await api.expect(422, 'PATCH', `/orders/${state.order1}/status`, {
        ...asAdmin(),
        body: { status: 'PAID' },
      });
      equal(
        field<string>(refused.body, 'error', 'code'),
        'STATUS_CHANGE_NOT_ALLOWED',
        'error.code',
      );
      const delivered = await api.expect(200, 'PATCH', `/orders/${state.order1}/status`, {
        ...asAdmin(),
        body: { status: 'DELIVERED' },
      });
      equal(field<string>(delivered.body, 'status'), 'DELIVERED', 'status comanda');
    },
  },
  {
    name: 'Notificari: 4 pentru comanda #1 (plasata, platita, expediata, livrata)',
    run: async () => {
      const notifications = await notificationsOf(state.order1);
      equal(notifications.length, 4, 'notificari');
      return notifications.join(' | ');
    },
  },
  {
    name: 'Comanda #2: checkout, anulare de ADMIN = rambursare + stoc repus',
    run: async () => {
      await addToCart(2);
      const { orderId } = await checkout();
      state.order2 = orderId;
      equal(await stockOfProduct(), INITIAL_STOCK - 1 - 2, 'stoc dupa comanda');
      const cancelled = await api.expect(200, 'PATCH', `/orders/${orderId}/status`, {
        ...asAdmin(),
        body: { status: 'CANCELLED' },
      });
      equal(field<string>(cancelled.body, 'status'), 'REFUNDED', 'status dupa anulare');
      const payment = await api.expect(200, 'GET', `/orders/${orderId}/payment`, asCustomer());
      equal(field<string>(payment.body, 'status'), 'REFUNDED', 'status plata');
      equal(await stockOfProduct(), INITIAL_STOCK - 1, 'stoc dupa anulare');
    },
  },
  {
    name: 'Notificari: 4 pentru comanda #2 (inclusiv anulata si rambursata)',
    run: async () => {
      equal((await notificationsOf(state.order2)).length, 4, 'notificari');
    },
  },
  {
    name: 'Re-comanda: cos recreat din comanda #2, apoi checkout (PAID)',
    run: async () => {
      const reorder = await api.expect(200, 'POST', `/orders/${state.order2}/reorder`, {
        ...asCustomer(),
        body: {},
      });
      equal(field<boolean>(reorder.body, 'cartCreated'), true, 'cartCreated');
      equal(
        field<string>(reorder.body, 'lines', 0, 'availability'),
        'AVAILABLE',
        'disponibilitate linie',
      );
      const cart = await api.expect(200, 'GET', '/cart', asCustomer());
      equal(field<number>(cart.body, 'itemCount'), 2, 'bucati in cos');
      const { orderId } = await checkout();
      state.order3 = orderId;
      equal(await orderStatus(orderId), 'PAID', 'status comanda');
    },
  },
  {
    name: 'Istoric comenzi client: 3 comenzi (PAID/DELIVERED/REFUNDED)',
    run: async () => {
      const page = await api.expect(200, 'GET', '/orders?limit=100', asCustomer());
      equal(field<number>(page.body, 'total'), 3, 'comenzi');
      const statuses = field<{ status: string }[]>(page.body, 'items')
        .map((order) => order.status)
        .sort();
      equal(statuses.join(','), 'DELIVERED,PAID,REFUNDED', 'statusuri');
    },
  },
  {
    name: 'Admin: comanda CHANGE_PRODUCT_PRICE, apoi undo (pretul revine)',
    run: async () => {
      const executed = await api.expect(201, 'POST', '/admin/commands', {
        ...asAdmin(),
        body: { type: 'CHANGE_PRODUCT_PRICE', productId: state.productId, amount: 12_345 },
      });
      state.commandId = field<string>(executed.body, 'id');
      equal(field<string>(executed.body, 'status'), 'SUCCEEDED', 'status comanda');
      const changed = await api.expect(200, 'GET', `/products/${state.productId}`);
      equal(field<number>(changed.body, 'price', 'amount'), 12_345, 'pret dupa comanda');

      const undone = await api.expect(
        200,
        'POST',
        `/admin/commands/${state.commandId}/undo`,
        asAdmin(),
      );
      equal(field<boolean>(undone.body, 'undone'), true, 'undone');
      const restored = await api.expect(200, 'GET', `/products/${state.productId}`);
      equal(field<number>(restored.body, 'price', 'amount'), PRICE_CENTS, 'pret dupa undo');
      await api.expect(409, 'POST', `/admin/commands/${state.commandId}/undo`, asAdmin());
    },
  },
  {
    name: 'Admin: istoricul comenzilor contine comanda anulata',
    run: async () => {
      const history = await api.expect(200, 'GET', '/admin/commands?limit=100', asAdmin());
      const record = field<{ id: string; undone: boolean }[]>(history.body, 'items').find(
        (item) => item.id === state.commandId,
      );
      check(
        record?.undone === true,
        'comanda anulata lipseste din istoric sau nu e marcata undone',
      );
    },
  },
  {
    name: 'Curatenie: sterge produsul si categoria create de smoke test',
    run: async () => {
      await api.expect(204, 'DELETE', `/products/${state.productId}`, asAdmin());
      await api.expect(204, 'DELETE', `/categories/${state.categoryId}`, asAdmin());
      state.cleaned = true;
    },
  },
];

function describeError(error: unknown): string {
  if (error instanceof CheckFailed) return error.message;
  if (error instanceof UnexpectedResponseError) return error.message;
  if (error instanceof TypeError && error.message === 'fetch failed') {
    return `aplicatia nu raspunde la ${BASE_URL} (porneste-o cu \`npm run dev\` sau \`npm start\`): ${String(error.cause)}`;
  }
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return `aplicatia de la ${BASE_URL} nu a raspuns in timpul asteptat`;
  }
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<number> {
  if (!process.env['SEED_ADMIN_PASSWORD']) {
    console.error('Smoke: seteaza SEED_ADMIN_PASSWORD (si, optional, SEED_ADMIN_EMAIL) in .env.');
    return 2;
  }

  console.log(`Smoke test pe ${BASE_URL} (rulare ${RUN_ID})\n`);
  const width = String(steps.length).length;
  let passed = 0;
  let failedAt = -1;

  for (const [index, step] of steps.entries()) {
    const label = `${String(index + 1).padStart(width, '0')}/${steps.length} ${step.name}`;
    if (failedAt >= 0) {
      console.log(`[SKIP] ${label}`);
      continue;
    }
    const started = Date.now();
    try {
      const detail = await step.run();
      passed += 1;
      console.log(
        `[PASS] ${label} (${Date.now() - started} ms)${detail ? `\n       ${detail}` : ''}`,
      );
    } catch (error) {
      failedAt = index;
      console.log(`[FAIL] ${label}\n       ${describeError(error)}`);
    }
  }

  try {
    await cleanup();
  } catch {
    // Curatenia e best-effort: nu schimba rezultatul testului.
  }

  console.log(
    `\nRezultat: ${passed}/${steps.length} pasi PASS${failedAt >= 0 ? ` (esec la pasul ${failedAt + 1})` : ''}`,
  );
  return failedAt >= 0 ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(describeError(error));
    process.exitCode = 1;
  });
