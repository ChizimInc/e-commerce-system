import 'dotenv/config';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createContainer } from '../src/composition-root';
import { loadConfig } from '../src/config';
import { createPrismaClient } from '../src/infrastructure/persistence/prisma-client';
import { PrismaUserRepository } from '../src/modules/identity/adapters/persistence/PrismaUserRepository';
import { BcryptPasswordHasher } from '../src/modules/identity/adapters/security/BcryptPasswordHasher';
import { BootstrapAdmin } from '../src/modules/identity/application/BootstrapAdmin';
import { RandomUuidGenerator } from '../src/shared';
import { ApiClient, errorCodeOf, field, type ApiResponse } from '../scripts/lib/api-client';

/**
 * Seed: administratorul si datele demo (categorii, produse, pachete, comenzi in toate starile).
 *
 * - Idempotent: ce exista deja (dupa email / nume) nu se recreeaza; comenzile demo se genereaza
 *   o singura data, doar cat timp clientul demo nu are nicio comanda.
 * - Fara parole implicite: SEED_ADMIN_PASSWORD si SEED_CUSTOMER_PASSWORD sunt obligatorii (minim 8 caractere).
 * - Datele demo NU se insereaza direct in baza de date: seed-ul porneste aplicatia reala (aceleasi
 *   use case-uri, validari si evenimente ca in productie) si o apeleaza prin HTTP, in acelasi proces.
 *   Singurele scrieri directe sunt contul ADMIN (rolul nu se poate cere prin API-ul public).
 */

const MIN_PASSWORD_LENGTH = 8;

interface CategorySeed {
  readonly name: string;
  readonly parent?: string;
}
interface ProductSeed {
  readonly name: string;
  readonly description: string;
  readonly priceCents: number;
  readonly stock: number;
  readonly category: string;
}
interface BundleSeed {
  readonly name: string;
  readonly description: string;
  readonly discountPercent: number;
  readonly items: readonly { readonly product: string; readonly quantity: number }[];
}

const CURRENCY = 'RON';

const CATEGORIES: readonly CategorySeed[] = [
  { name: 'Electronice' },
  { name: 'Periferice', parent: 'Electronice' },
  { name: 'Casă și birou' },
  { name: 'Sport și drumeții' },
  { name: 'Cărți' },
];

const PRODUCTS: readonly ProductSeed[] = [
  {
    name: 'Laptop Pro 15',
    description: 'Ultrabook cu 16 GB RAM și SSD de 512 GB',
    priceCents: 399900,
    stock: 12,
    category: 'Electronice',
  },
  {
    name: 'Smartphone X12',
    description: 'Telefon cu ecran de 6.5 inci și 128 GB',
    priceCents: 249900,
    stock: 25,
    category: 'Electronice',
  },
  {
    name: 'Căști wireless',
    description: 'Căști Bluetooth cu anulare de zgomot',
    priceCents: 29900,
    stock: 40,
    category: 'Electronice',
  },
  {
    name: 'Mouse ergonomic',
    description: 'Mouse fără fir, 6 butoane',
    priceCents: 12900,
    stock: 60,
    category: 'Periferice',
  },
  {
    name: 'Tastatură mecanică',
    description: 'Tastatură cu iluminare, switch-uri tactile',
    priceCents: 34900,
    stock: 35,
    category: 'Periferice',
  },
  {
    name: 'Monitor 27 inci',
    description: 'Monitor IPS QHD, 75 Hz',
    priceCents: 89900,
    stock: 15,
    category: 'Periferice',
  },
  {
    name: 'Scaun ergonomic',
    description: 'Scaun de birou cu suport lombar reglabil',
    priceCents: 79900,
    stock: 10,
    category: 'Casă și birou',
  },
  {
    name: 'Lampă de birou LED',
    description: 'Lampă cu trei temperaturi de culoare',
    priceCents: 8900,
    stock: 50,
    category: 'Casă și birou',
  },
  {
    name: 'Suport pentru laptop',
    description: 'Suport din aluminiu, reglabil pe înălțime',
    priceCents: 7900,
    stock: 45,
    category: 'Casă și birou',
  },
  {
    name: 'Rucsac de drumeție 40L',
    description: 'Rucsac impermeabil cu cadru dorsal ventilat',
    priceCents: 19900,
    stock: 30,
    category: 'Sport și drumeții',
  },
  {
    name: 'Saltea yoga',
    description: 'Saltea antiderapantă de 6 mm',
    priceCents: 7500,
    stock: 40,
    category: 'Sport și drumeții',
  },
  {
    name: 'Gantere reglabile 2x10 kg',
    description: 'Pereche de gantere cu discuri schimbabile',
    priceCents: 29900,
    stock: 20,
    category: 'Sport și drumeții',
  },
  {
    name: 'Clean Architecture',
    description: 'Robert C. Martin, ghid de arhitectură software',
    priceCents: 8500,
    stock: 100,
    category: 'Cărți',
  },
  {
    name: 'Design Patterns',
    description: 'Gamma, Helm, Johnson, Vlissides: patternurile clasice',
    priceCents: 11000,
    stock: 80,
    category: 'Cărți',
  },
];

const BUNDLES: readonly BundleSeed[] = [
  {
    name: 'Set birou',
    description: 'Mouse, tastatură și suport pentru laptop',
    discountPercent: 10,
    items: [
      { product: 'Mouse ergonomic', quantity: 1 },
      { product: 'Tastatură mecanică', quantity: 1 },
      { product: 'Suport pentru laptop', quantity: 1 },
    ],
  },
  {
    name: 'Pachet fitness',
    description: 'Saltea yoga și gantere reglabile',
    discountPercent: 15,
    items: [
      { product: 'Saltea yoga', quantity: 1 },
      { product: 'Gantere reglabile 2x10 kg', quantity: 1 },
    ],
  },
];

const DEMO_ADDRESS = {
  recipientName: 'Client Demo',
  street: 'Str. Exemplului 1',
  city: 'București',
  postalCode: '010101',
  country: 'RO',
};

type DeliveryMethod = 'STANDARD' | 'EXPRESS' | 'STORE_PICKUP';
type PaymentMethod = 'CARD' | 'PAYPAL' | 'CASH_ON_DELIVERY';

function requireSecret(name: string): string {
  const value = process.env[name];
  if (!value || value.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Seed: seteaza ${name} in .env (minim ${MIN_PASSWORD_LENGTH} caractere).`);
  }
  return value;
}

function listen(app: ReturnType<typeof createContainer>['app']): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

async function login(api: ApiClient, email: string, password: string): Promise<string> {
  const response = await api.call('POST', '/auth/login', { body: { email, password } });
  if (response.status !== 200) {
    throw new Error(
      `Seed: login esuat pentru ${email} (${response.status}). Daca contul exista deja, parola lui difera de cea din .env: ` +
        'foloseste parola corecta sau reseteaza baza de date (docker compose down -v).',
    );
  }
  return field<string>(response.body, 'accessToken');
}

/** Starile in care trebuie sa ajunga cele 6 comenzi demo (sortate alfabetic, pentru comparatie). */
const EXPECTED_ORDER_STATUSES = [
  'CANCELLED',
  'DELIVERED',
  'NEW',
  'PAID',
  'REFUNDED',
  'SHIPPED',
] as const;

function assertOrderStatuses(actual: readonly string[], context: string): void {
  const sorted = [...actual].sort();
  if (sorted.join(',') !== EXPECTED_ORDER_STATUSES.join(',')) {
    throw new Error(
      `Seed: ${context}: stari gasite [${sorted.join(', ')}], asteptate [${EXPECTED_ORDER_STATUSES.join(', ')}]. ` +
        'Reseteaza baza de date (docker compose down -v) si ruleaza din nou migratiile si seed-ul.',
    );
  }
}

/** Seed-ul de date demo, apelat prin API-ul aplicatiei reale. */
class DemoData {
  constructor(
    private readonly api: ApiClient,
    private readonly adminToken: string,
    private readonly customerToken: string,
  ) {}

  async categories(): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    const collect = (nodes: readonly { id: string; name: string; children: unknown[] }[]): void => {
      for (const node of nodes) {
        ids.set(node.name, node.id);
        collect(node.children as { id: string; name: string; children: unknown[] }[]);
      }
    };
    const existing = await this.api.expect(200, 'GET', '/categories');
    collect(field<{ id: string; name: string; children: unknown[] }[]>(existing.body, 'items'));

    let created = 0;
    for (const category of CATEGORIES) {
      if (ids.has(category.name)) continue;
      const parentId = category.parent ? ids.get(category.parent) : null;
      if (category.parent && !parentId)
        throw new Error(`Categorie parinte lipsa: ${category.parent}`);
      const response = await this.api.expect(201, 'POST', '/categories', {
        token: this.adminToken,
        body: { name: category.name, parentId: parentId ?? null },
      });
      ids.set(category.name, field<string>(response.body, 'id'));
      created += 1;
    }
    console.log(`Categorii: ${created} create, ${CATEGORIES.length - created} existente`);
    return ids;
  }

  async products(categoryIds: ReadonlyMap<string, string>): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    for (let offset = 0; ; offset += 100) {
      const page = await this.api.expect(200, 'GET', `/products?limit=100&offset=${offset}`);
      const items = field<{ id: string; name: string }[]>(page.body, 'items');
      items.forEach((item) => ids.set(item.name, item.id));
      if (items.length < 100) break;
    }

    let created = 0;
    for (const product of PRODUCTS) {
      if (ids.has(product.name)) continue;
      const response = await this.api.expect(201, 'POST', '/products', {
        token: this.adminToken,
        body: {
          name: product.name,
          description: product.description,
          price: { amount: product.priceCents, currency: CURRENCY },
          stock: product.stock,
          categoryId: categoryIds.get(product.category) ?? null,
        },
      });
      ids.set(product.name, field<string>(response.body, 'id'));
      created += 1;
    }
    console.log(`Produse: ${created} create, ${PRODUCTS.length - created} existente`);
    return ids;
  }

  async bundles(productIds: ReadonlyMap<string, string>): Promise<Map<string, string>> {
    const existing = await this.api.expect(200, 'GET', '/bundles');
    const ids = new Map<string, string>();
    field<{ id: string; name: string }[]>(existing.body, 'items').forEach((bundle) =>
      ids.set(bundle.name, bundle.id),
    );

    let created = 0;
    for (const bundle of BUNDLES) {
      if (ids.has(bundle.name)) continue;
      const response = await this.api.expect(201, 'POST', '/bundles', {
        token: this.adminToken,
        body: {
          name: bundle.name,
          description: bundle.description,
          discountPercent: bundle.discountPercent,
          items: bundle.items.map((item) => ({
            productId: this.idOf(productIds, item.product),
            quantity: item.quantity,
          })),
        },
      });
      ids.set(bundle.name, field<string>(response.body, 'id'));
      created += 1;
    }
    console.log(`Pachete: ${created} create, ${BUNDLES.length - created} existente`);
    return ids;
  }

  /** Comenzile demo se genereaza o singura data: daca clientul are deja comenzi, nu se adauga altele. */
  async orders(
    products: ReadonlyMap<string, string>,
    bundles: ReadonlyMap<string, string>,
  ): Promise<void> {
    this.itemIds = new Map([...products, ...bundles]);
    const mine = await this.api.expect(200, 'GET', '/orders?limit=100', {
      token: this.customerToken,
    });
    if (field<number>(mine.body, 'total') > 0) {
      // Un seed intrerupt a lasat un set partial: nu il raportam ca reusit.
      assertOrderStatuses(
        field<{ status: string }[]>(mine.body, 'items').map((order) => order.status),
        'clientul are deja comenzi, dar nu sunt cele 6 comenzi demo complete',
      );
      console.log('Comenzi demo: exista deja, nu se adauga altele');
      return;
    }

    // Un seed intrerupt anterior poate fi lasat articole in cosul clientului: pornim de la un cos gol.
    await this.api.expect(200, 'DELETE', '/cart', { token: this.customerToken });

    // Preferinte de notificare: istoricul clientului arata mai multe canale (implicit doar EMAIL).
    await this.api.expect(200, 'PUT', '/notifications/preferences', {
      token: this.customerToken,
      body: { channels: ['EMAIL', 'PUSH'] },
    });

    // NEW: creata, neplatita.
    const newOrder = await this.place(
      [
        ['Căști wireless', 1],
        ['Lampă de birou LED', 2],
      ],
      'STANDARD',
      'CARD',
    );
    // PAID: plata ramburs, ridicare din magazin.
    const paid = await this.checkout(
      [
        ['Tastatură mecanică', 1],
        ['Mouse ergonomic', 1],
      ],
      'STORE_PICKUP',
      'CASH_ON_DELIVERY',
    );
    // SHIPPED: plata PayPal, curier rapid.
    const shipped = await this.checkout([['Monitor 27 inci', 1]], 'EXPRESS', 'PAYPAL');
    await this.ship(shipped);
    // DELIVERED: laptop + pachet, card, posta.
    const delivered = await this.checkout(
      [
        ['Laptop Pro 15', 1],
        ['Set birou', 1],
      ],
      'STANDARD',
      'CARD',
    );
    await this.ship(delivered);
    await this.changeStatus(delivered, 'DELIVERED');
    // CANCELLED: creata, apoi anulata de admin (stocul revine).
    const cancelled = await this.place([['Scaun ergonomic', 1]], 'STANDARD', 'CARD');
    await this.changeStatus(cancelled, 'CANCELLED');
    // REFUNDED: platita, apoi anulata de admin (rambursare + stoc repus).
    const refunded = await this.checkout(
      [
        ['Rucsac de drumeție 40L', 1],
        ['Saltea yoga', 1],
      ],
      'STANDARD',
      'CARD',
    );
    await this.changeStatus(refunded, 'CANCELLED');

    // O comanda de administrare in istoricul auditabil (reaprovizionare, anulabila cu undo).
    await this.api.expect(201, 'POST', '/admin/commands', {
      token: this.adminToken,
      body: { type: 'ADJUST_STOCK', productId: this.idOf(products, 'Monitor 27 inci'), delta: 10 },
    });

    const statuses = await Promise.all(
      [newOrder, paid, shipped, delivered, cancelled, refunded].map((id) => this.statusOf(id)),
    );
    assertOrderStatuses(statuses, 'comenzile demo nu au ajuns in starile dorite');
    console.log(`Comenzi demo create, in starile: ${statuses.join(', ')}`);
  }

  /** Produsele si pachetele care pot ajunge in cos, dupa nume (se completeaza in `orders`). */
  private itemIds = new Map<string, string>();

  private idOf(ids: ReadonlyMap<string, string>, name: string): string {
    const id = ids.get(name);
    if (!id) throw new Error(`Seed: produsul sau pachetul "${name}" nu exista`);
    return id;
  }

  private async fillCart(lines: readonly (readonly [string, number])[]): Promise<void> {
    for (const [name, quantity] of lines) {
      await this.api.expect(200, 'POST', '/cart/items', {
        token: this.customerToken,
        body: { itemId: this.idOf(this.itemIds, name), quantity },
      });
    }
  }

  /** `POST /orders`: comanda ramane NEW. */
  private async place(
    lines: readonly (readonly [string, number])[],
    deliveryMethod: DeliveryMethod,
    paymentMethod: PaymentMethod,
  ): Promise<string> {
    await this.fillCart(lines);
    const response = await this.api.expect(201, 'POST', '/orders', {
      token: this.customerToken,
      body: { address: DEMO_ADDRESS, deliveryMethod, paymentMethod },
    });
    return field<string>(response.body, 'id');
  }

  /** `POST /checkout`: comanda se creeaza si se plateste (PAID). */
  private async checkout(
    lines: readonly (readonly [string, number])[],
    deliveryMethod: DeliveryMethod,
    paymentMethod: PaymentMethod,
  ): Promise<string> {
    await this.fillCart(lines);
    const response = await this.api.expect(201, 'POST', '/checkout', {
      token: this.customerToken,
      body: { address: DEMO_ADDRESS, deliveryMethod, paymentMethod },
    });
    return field<string>(response.body, 'order', 'id');
  }

  private async ship(orderId: string): Promise<void> {
    await this.api.expect(201, 'POST', `/orders/${orderId}/shipment`, { token: this.adminToken });
  }

  private async changeStatus(orderId: string, status: 'DELIVERED' | 'CANCELLED'): Promise<void> {
    await this.api.expect(200, 'PATCH', `/orders/${orderId}/status`, {
      token: this.adminToken,
      body: { status },
    });
  }

  private async statusOf(orderId: string): Promise<string> {
    const response: ApiResponse = await this.api.expect(200, 'GET', `/orders/${orderId}`, {
      token: this.customerToken,
    });
    return field<string>(response.body, 'status');
  }
}

async function main(): Promise<void> {
  const adminEmail = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@example.com';
  const adminPassword = requireSecret('SEED_ADMIN_PASSWORD');
  const customerEmail = process.env['SEED_CUSTOMER_EMAIL'] ?? 'client@example.com';
  const customerPassword = requireSecret('SEED_CUSTOMER_PASSWORD');

  // Aceeasi configurare ca in productie, cu doua ajustari doar pentru seed: loguri mai putine
  // si fara limita anti-frauda de comenzi (clientul demo plaseaza 6 comenzi intr-un minut).
  const config = { ...loadConfig(), LOG_LEVEL: 'warn' as const, FRAUD_MAX_ORDERS_PER_WINDOW: 1000 };

  // 1) Administratorul: singurul cont creat direct in baza de date (ADMIN nu se poate cere prin API).
  const prisma = createPrismaClient(config.DATABASE_URL);
  try {
    const outcome = await new BootstrapAdmin(
      new PrismaUserRepository(prisma),
      new BcryptPasswordHasher(config.BCRYPT_ROUNDS),
      new RandomUuidGenerator(),
    ).execute(adminEmail, adminPassword);
    console.log(outcome === 'created' ? 'Administrator creat' : 'Administratorul exista deja');
  } finally {
    await prisma.$disconnect();
  }

  // 2) Restul, prin aplicatia reala.
  const container = createContainer(config);
  const server = await listen(container.app);
  try {
    const api = new ApiClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);

    const registered = await api.call('POST', '/auth/register', {
      body: { email: customerEmail, password: customerPassword },
    });
    if (registered.status !== 201 && errorCodeOf(registered) !== 'EMAIL_TAKEN') {
      throw new Error(`Seed: inregistrarea clientului demo a esuat (${registered.status})`);
    }
    console.log(registered.status === 201 ? 'Client demo creat' : 'Clientul demo exista deja');

    const adminToken = await login(api, adminEmail, adminPassword);
    const customerToken = await login(api, customerEmail, customerPassword);

    const demo = new DemoData(api, adminToken, customerToken);
    const categoryIds = await demo.categories();
    const productIds = await demo.products(categoryIds);
    const bundleIds = await demo.bundles(productIds);
    await demo.orders(productIds, bundleIds);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await container.shutdown();
  }
  console.log(`Seed terminat. Conturi: ${adminEmail} (ADMIN), ${customerEmail} (CUSTOMER).`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
