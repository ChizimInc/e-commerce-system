/**
 * Client HTTP minimal pentru scripturile `db:seed` si `smoke`: foloseste `fetch`-ul din Node,
 * fara dependente noi. Seed-ul il indreapta spre aplicatia reala pornita in acelasi proces,
 * iar smoke test-ul spre aplicatia pornita separat (BASE_URL).
 */

export interface ApiResponse {
  readonly status: number;
  /** Corpul JSON (sau `null` daca raspunsul nu are corp). */
  readonly body: unknown;
}

export interface CallOptions {
  readonly token?: string;
  readonly body?: unknown;
}

/** Cat asteptam un raspuns inainte sa consideram aplicatia blocata (altfel un server care nu raspunde ar bloca scriptul). */
const REQUEST_TIMEOUT_MS = 30_000;

/** Cererea a primit alt status decat cel asteptat; mesajul include codul de eroare al API-ului. */
export class UnexpectedResponseError extends Error {
  constructor(
    message: string,
    readonly response: ApiResponse,
  ) {
    super(message);
    this.name = 'UnexpectedResponseError';
  }
}

/** Codul de eroare (`error.code`) dintr-un raspuns de eroare al API-ului, daca exista. */
export function errorCodeOf(response: ApiResponse): string | undefined {
  const body = response.body;
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const error = body.error;
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const code = error.code;
      return typeof code === 'string' ? code : undefined;
    }
  }
  return undefined;
}

export class ApiClient {
  constructor(private readonly baseUrl: string) {}

  async call(method: string, path: string, options: CallOptions = {}): Promise<ApiResponse> {
    const headers: Record<string, string> = {};
    if (options.token !== undefined) headers['Authorization'] = `Bearer ${options.token}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    return { status: response.status, body };
  }

  /** Ca `call`, dar arunca daca statusul nu este cel asteptat (cu codul de eroare in mesaj). */
  async expect(
    expected: number | readonly number[],
    method: string,
    path: string,
    options: CallOptions = {},
  ): Promise<ApiResponse> {
    const response = await this.call(method, path, options);
    const accepted = typeof expected === 'number' ? [expected] : expected;
    if (!accepted.includes(response.status)) {
      const code = errorCodeOf(response);
      throw new UnexpectedResponseError(
        `${method} ${path}: asteptat ${accepted.join('/')}, primit ${response.status}${code ? ` (${code})` : ''}`,
        response,
      );
    }
    return response;
  }
}

/** Accesul tipizat la un camp al unui corp JSON necunoscut (ex. `field<string>(res.body, 'id')`). */
export function field<T>(body: unknown, ...path: readonly (string | number)[]): T {
  let current: unknown = body;
  for (const key of path) {
    if (typeof current !== 'object' || current === null || !(key in current)) {
      throw new Error(`Campul ${path.join('.')} lipseste din raspuns`);
    }
    current = (current as Record<string | number, unknown>)[key];
  }
  return current as T;
}
