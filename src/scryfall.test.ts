import { describe, expect, it, vi } from 'vitest';
import { abilitiesOf, ScryfallClient, ScryfallError, USER_AGENT } from './scryfall';

const rhystic = {
  id: 'rs-1',
  name: 'Rhystic Study',
  mana_cost: '{2}{U}',
  type_line: 'Enchantment',
  oracle_text: 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.',
  scryfall_uri: 'https://scryfall.com/card/x/1/rhystic-study',
  image_uris: { normal: 'https://img/rs.jpg' },
};

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('ScryfallClient', () => {
  it('fetches a card by name with the right headers, then serves it from the cache', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => ok(rhystic));
    const store = memoryStore();
    const client = new ScryfallClient({ fetchFn, store });

    const card = await client.getCardByName('rhystic');
    expect(card.name).toBe('Rhystic Study');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.scryfall.com/cards/named?fuzzy=rhystic');
    expect((init!.headers as Record<string, string>)['User-Agent']).toBe(USER_AGENT);

    await client.getCardByName('Rhystic Study');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // A new client (e.g. after a reload) reads the saved cache.
    const again = new ScryfallClient({ fetchFn, store });
    expect(again.cachedCards().map((c) => c.name)).toEqual(['Rhystic Study']);
  });

  it('waits at least 100 ms between requests', async () => {
    const times: number[] = [];
    const fetchFn = vi.fn(async () => {
      times.push(performance.now());
      return ok({ data: [] });
    });
    const client = new ScryfallClient({ fetchFn });
    await Promise.all([client.autocomplete('aa'), client.autocomplete('bb'), client.autocomplete('cc')]);
    expect(times).toHaveLength(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(95);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(95);
  });

  it('reports Scryfall errors', async () => {
    const fetchFn = async () =>
      new Response(JSON.stringify({ details: 'No card found' }), { status: 404 });
    const client = new ScryfallClient({ fetchFn });
    await expect(client.getCardByName('zzzz')).rejects.toEqual(new ScryfallError('No card found', 404));
  });

  it('splits double-faced cards into abilities from both faces', async () => {
    const fetchFn = async () =>
      ok({
        id: 'dfc',
        name: 'Front // Back',
        scryfall_uri: 'u',
        card_faces: [
          { name: 'Front', oracle_text: 'Flying\nWhen this enters, draw a card.' },
          { name: 'Back', oracle_text: 'At the beginning of your upkeep, you may scry 1.' },
        ],
      });
    const card = await new ScryfallClient({ fetchFn }).getCardByName('front');
    expect(abilitiesOf(card)).toEqual([
      'Flying',
      'When this enters, draw a card.',
      'At the beginning of your upkeep, you may scry 1.',
    ]);
  });
});
