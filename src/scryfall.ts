// Small Scryfall client: card lookup by name, autocomplete, and a local cache.
//
// Scryfall's API guidelines (https://scryfall.com/docs/api):
//  - keep to roughly 10 requests per second (we wait at least 100 ms between calls)
//  - send an Accept header, and a descriptive User-Agent where the runtime allows it.
//    Browsers do not let pages set User-Agent, so in the browser we identify the app
//    with Accept only; the header is sent when this code runs in Node (tests, scripts).
//  - cache what you fetch: card data changes rarely, so we keep cards for 7 days.

export interface CardFace {
  name: string;
  manaCost: string;
  typeLine: string;
  oracleText: string;
}

export interface Card {
  id: string;
  name: string;
  manaCost: string;
  typeLine: string;
  oracleText: string;
  imageUrl?: string;
  scryfallUri: string;
  faces: CardFace[];
}

const API = 'https://api.scryfall.com';
const MIN_GAP_MS = 100;
const CACHE_KEY = 'mtg-stack-saver:card-cache:v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const USER_AGENT = 'MTGStackSaver/0.1 (https://github.com/CozmicZencho/MTG-Stack-Saver)';

export class ScryfallError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Minimal key/value storage so tests can swap localStorage out. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface CacheEntry {
  card: Card;
  savedAt: number;
}

// Raw shape of the fields we use from Scryfall's card object.
interface RawFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  image_uris?: { normal?: string };
}
interface RawCard extends RawFace {
  id: string;
  scryfall_uri: string;
  card_faces?: RawFace[];
}

export function toCard(raw: RawCard): Card {
  const faces: CardFace[] = (raw.card_faces ?? [raw]).map((f) => ({
    name: f.name,
    manaCost: f.mana_cost ?? '',
    typeLine: f.type_line ?? '',
    oracleText: f.oracle_text ?? '',
  }));
  return {
    id: raw.id,
    name: raw.name,
    manaCost: raw.mana_cost ?? faces.map((f) => f.manaCost).filter(Boolean).join(' // '),
    typeLine: raw.type_line ?? faces.map((f) => f.typeLine).join(' // '),
    oracleText: faces.map((f) => f.oracleText).join('\n//\n'),
    imageUrl: raw.image_uris?.normal ?? raw.card_faces?.[0]?.image_uris?.normal,
    scryfallUri: raw.scryfall_uri,
    faces,
  };
}

const normalize = (name: string) => name.trim().toLowerCase();

export class ScryfallClient {
  private lastRequest = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private cache: Record<string, CacheEntry>;
  private readonly fetchFn: FetchFn;
  private readonly store?: KeyValueStore;
  private readonly now: () => number;

  constructor(opts: { fetchFn?: FetchFn; store?: KeyValueStore; now?: () => number } = {}) {
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.store = opts.store;
    this.now = opts.now ?? (() => Date.now());
    this.cache = this.loadCache();
  }

  /** Cards saved locally, newest first. */
  cachedCards(): Card[] {
    const byId = new Map<string, CacheEntry>();
    for (const e of Object.values(this.cache)) byId.set(e.card.id, e);
    return [...byId.values()].sort((a, b) => b.savedAt - a.savedAt).map((e) => e.card);
  }

  /** Look up a card by (fuzzy) name, using the local cache first. */
  async getCardByName(name: string): Promise<Card> {
    const key = normalize(name);
    const hit = this.cache[key];
    if (hit && this.now() - hit.savedAt < CACHE_TTL_MS) return hit.card;

    const raw = await this.request<RawCard>(`/cards/named?fuzzy=${encodeURIComponent(name.trim())}`);
    const card = toCard(raw);
    const entry = { card, savedAt: this.now() };
    // Store under both what was typed and the real name, so either finds it next time.
    this.cache[key] = entry;
    this.cache[normalize(card.name)] = entry;
    this.saveCache();
    return card;
  }

  /** Up to 20 card-name suggestions for a partial name. */
  async autocomplete(partial: string): Promise<string[]> {
    if (partial.trim().length < 2) return [];
    const res = await this.request<{ data: string[] }>(
      `/cards/autocomplete?q=${encodeURIComponent(partial.trim())}`,
    );
    return res.data;
  }

  // Requests run one at a time with at least MIN_GAP_MS between them.
  private request<T>(path: string): Promise<T> {
    const run = async (): Promise<T> => {
      const wait = this.lastRequest + MIN_GAP_MS - this.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastRequest = this.now();

      const headers: Record<string, string> = { Accept: 'application/json;q=0.9,*/*;q=0.8' };
      if (typeof window === 'undefined') headers['User-Agent'] = USER_AGENT;

      const res = await this.fetchFn(`${API}${path}`, { headers });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const details = (body as { details?: string } | null)?.details;
        throw new ScryfallError(details ?? `Scryfall request failed (${res.status})`, res.status);
      }
      return body as T;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private loadCache(): Record<string, CacheEntry> {
    try {
      const text = this.store?.getItem(CACHE_KEY);
      return text ? (JSON.parse(text) as Record<string, CacheEntry>) : {};
    } catch {
      return {};
    }
  }

  private saveCache() {
    try {
      this.store?.setItem(CACHE_KEY, JSON.stringify(this.cache));
    } catch {
      // Storage full or blocked: the in-memory cache still works for this session.
    }
  }
}

/** Split oracle text into separate abilities (one per paragraph). */
export function abilitiesOf(card: Card): string[] {
  return card.faces
    .flatMap((f) => f.oracleText.split('\n'))
    .map((s) => s.trim())
    .filter(Boolean);
}
