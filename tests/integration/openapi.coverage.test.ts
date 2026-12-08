import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { openApiDocument } from '../../src/infrastructure/http/openapi';
import { buildTestApp } from '../helpers/app';

/**
 * Audit STRUCTURAL al documentatiei OpenAPI fata de aplicatia reala: fiecare ruta Express este documentata,
 * fiecare operatie are descriere, raspunsuri de succes si de eroare (cu schema `Error`), iar securitatea (Bearer)
 * din document coincide cu comportamentul real (401 fara token, 403 pentru un CUSTOMER pe rute ADMIN).
 * Nu verifica daca fiecare cod de eroare documentat poate fi intors efectiv (asta ramane la review), iar exemplele
 * de cerere sunt validate la incarcarea documentului (`jsonBody` ruleaza schema pe ele).
 */

type Json = Record<string, unknown>;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
type Method = (typeof METHODS)[number];

interface Operation {
  readonly method: Method;
  readonly path: string; // forma OpenAPI: /orders/{id}
  readonly operation: Json;
}

const doc: Json = openApiDocument;

/** Valoarea ca text (sir gol daca nu e un sir): evita stringificarea obiectelor in verificari. */
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const paths = doc['paths'] as Record<string, Json>;
const schemas = (doc['components'] as Json)['schemas'] as Record<string, Json>;

const operations: Operation[] = Object.entries(paths).flatMap(([path, item]) =>
  METHODS.filter((method) => item[method] !== undefined).map((method) => ({
    method,
    path,
    operation: item[method] as Json,
  })),
);

const label = (op: Operation): string => `${op.method.toUpperCase()} ${op.path}`;
const responsesOf = (op: Operation): Record<string, Json> => op.operation['responses'] as never;

/** Rutele montate efectiv in Express (routerele sunt montate la radacina, fara prefix). */
interface ExpressLayer {
  route?: { path: string; methods: Record<string, boolean> };
  handle?: { stack?: ExpressLayer[] };
}
function expressRoutes(stack: readonly ExpressLayer[]): string[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      return Object.keys(layer.route.methods).map(
        (method) => `${method.toUpperCase()} ${layer.route!.path.replace(/:(\w+)/g, '{$1}')}`,
      );
    }
    return layer.handle?.stack ? expressRoutes(layer.handle.stack) : [];
  });
}

const SAMPLE_UUID = '00000000-0000-4000-8000-000000000000';
const concretePath = (path: string): string =>
  path.replace('{provider}', 'stripe').replace(/\{\w+\}/g, SAMPLE_UUID);

function collectRefs(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) node.forEach((child) => collectRefs(child, found));
  else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') found.add(value);
      else collectRefs(value, found);
    }
  }
  return found;
}

describe('OpenAPI: acoperire si corectitudine', () => {
  const testApp = buildTestApp();

  it('documenteaza exact rutele montate in aplicatie (nici lipsuri, nici rute fantoma)', () => {
    const mounted = expressRoutes(
      (testApp.app as unknown as { router: { stack: ExpressLayer[] } }).router.stack,
    );
    // /docs si fallback-ul 404 nu sunt rute de business.
    const documented = operations.map(label);
    expect(documented.length).toBeGreaterThan(40);
    expect([...mounted].sort()).toEqual([...documented].sort());
  });

  it('toate referintele $ref se rezolva la scheme existente', () => {
    for (const reference of collectRefs(doc)) {
      const name = reference.replace('#/components/schemas/', '');
      expect(schemas[name], reference).toBeDefined();
    }
  });

  it('declara schema Bearer si toate tag-urile folosite', () => {
    const security = (doc['components'] as Json)['securitySchemes'] as Record<string, Json>;
    expect(security['bearerAuth']).toMatchObject({ type: 'http', scheme: 'bearer' });
    const declared = new Set((doc['tags'] as { name: string }[]).map((tag) => tag.name));
    for (const op of operations) {
      const tags = op.operation['tags'] as string[] | undefined;
      expect(tags?.length, label(op)).toBe(1);
      expect(declared.has(tags![0]!), `${label(op)}: tag nedeclarat`).toBe(true);
    }
    for (const tag of declared) {
      expect(
        operations.some((op) => (op.operation['tags'] as string[])[0] === tag),
        `tag fara operatii: ${tag}`,
      ).toBe(true);
    }
  });

  describe.each(operations.map((op) => [label(op), op] as const))('%s', (_name, op) => {
    const responses = responsesOf(op);

    it('are rezumat si descriere', () => {
      expect(textOf(op.operation['summary']).length, 'summary').toBeGreaterThan(5);
      expect(textOf(op.operation['description']).length, 'description').toBeGreaterThan(30);
    });

    it('are un raspuns de succes cu schema (sau 204) si fiecare raspuns are descriere', () => {
      const success = Object.keys(responses).filter((code) => code.startsWith('2'));
      expect(success.length, 'niciun raspuns 2xx').toBeGreaterThan(0);
      for (const [code, response] of Object.entries(responses)) {
        expect(textOf(response['description']).length, `${code}: descriere`).toBeGreaterThan(3);
        if (code !== '204') {
          const content = response['content'] as Record<string, Json> | undefined;
          expect(content?.['application/json']?.['schema'], `${code}: schema`).toBeDefined();
        }
      }
    });

    it('raspunsurile de eroare folosesc schema Error', () => {
      for (const [code, response] of Object.entries(responses)) {
        if (!/^[45]/.test(code) || op.path === '/health') continue;
        // 402 la checkout e un rezultat partial (comanda creata, plata esuata), nu o eroare.
        if (op.path === '/checkout' && code === '402') continue;
        const schema = (response['content'] as Json)['application/json'] as Json;
        expect(schema['schema'], `${code}`).toEqual({ $ref: '#/components/schemas/Error' });
      }
    });

    it('documenteaza 400 cand are corp, parametri de cale sau de query', () => {
      const hasInput =
        op.operation['requestBody'] !== undefined ||
        (Array.isArray(op.operation['parameters']) && op.operation['parameters'].length > 0);
      if (hasInput && op.path !== '/payments/webhooks/{provider}') {
        expect(responses['400'], 'lipseste 400').toBeDefined();
      }
    });

    it('corpul cererii (daca exista) are schema JSON', () => {
      const body = op.operation['requestBody'] as Json | undefined;
      if (body) {
        const content = body['content'] as Record<string, Json>;
        expect(content['application/json']?.['schema']).toBeDefined();
      }
    });

    it('parametrii de cale din URL sunt declarati', () => {
      const declared = (
        (op.operation['parameters'] as { name: string; in: string }[] | undefined) ?? []
      )
        .filter((parameter) => parameter.in === 'path')
        .map((parameter) => parameter.name);
      const inUrl = [...op.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
      expect(declared.sort()).toEqual(inUrl.sort());
    });

    it('securitatea Bearer si 401/403 din document coincid cu comportamentul real', async () => {
      const url = concretePath(op.path);
      const anonymous = await request(testApp.app)[op.method](url).send({});
      const documentedSecured = (op.operation['security'] as unknown[] | undefined)?.length;

      if (anonymous.status === 401) {
        expect(documentedSecured, 'ruta cere token, dar nu are security').toBe(1);
        expect(responses['401'], 'lipseste 401').toBeDefined();
      } else {
        expect(documentedSecured, 'ruta e publica, dar are security').toBeUndefined();
        // Singura ruta publica cu 401: credentiale gresite la login.
        if (op.path !== '/auth/login') {
          expect(responses['401'], '401 pe ruta publica').toBeUndefined();
        }
      }

      if (documentedSecured) {
        const customer = await testApp.customerToken('audit-customer@test.local');
        const asCustomer = await request(testApp.app)
          [op.method](url)
          .set('Authorization', `Bearer ${customer}`)
          .send({});
        if (asCustomer.status === 403) {
          expect(responses['403'], 'ruta ADMIN fara 403 documentat').toBeDefined();
        } else {
          expect(responses['403'], '403 documentat, dar ruta nu il intoarce').toBeUndefined();
        }
      }
    });
  });
});
