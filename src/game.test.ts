import { describe, expect, it } from 'vitest';
import { gameReducer, historyReducer, initialHistory, newGame, type GameState, type StackItem } from './game';

const players = [
  { id: 'a', name: 'Alice' },
  { id: 'b', name: 'Bob' },
  { id: 'c', name: 'Cara' },
  { id: 'd', name: 'Dev' },
];

let n = 0;
const item = (controllerId: string, source: string, optional = false): StackItem => ({
  id: `i${n++}`,
  kind: 'trigger',
  controllerId,
  source,
  text: '',
  optional,
});

const run = (state: GameState, ...actions: Parameters<typeof gameReducer>[1][]) =>
  actions.reduce(gameReducer, state);

describe('stack', () => {
  it('resolves last in, first out', () => {
    const s = run(
      newGame(players),
      { type: 'castToStack', item: item('a', 'First') },
      { type: 'castToStack', item: item('b', 'Second') },
      { type: 'resolveTop' },
    );
    expect(s.stack.map((i) => i.source)).toEqual(['First']);
  });

  it('puts simultaneous triggers on in APNAP order, keeping each player\'s order', () => {
    // Active player is Cara; turn order after her is Dev, Alice, Bob.
    const s = run(
      newGame(players),
      { type: 'setActivePlayer', id: 'c' },
      { type: 'queueTrigger', item: item('a', 'A1') },
      { type: 'queueTrigger', item: item('c', 'C1') },
      { type: 'queueTrigger', item: item('b', 'B1') },
      { type: 'queueTrigger', item: item('c', 'C2') },
      { type: 'queueTrigger', item: item('d', 'D1') },
      { type: 'commitPending' },
    );
    expect(s.pending).toEqual([]);
    // Bottom to top: active player's first, so they resolve last.
    expect(s.stack.map((i) => i.source)).toEqual(['C1', 'C2', 'D1', 'A1', 'B1']);
  });

  it('lets a player reorder only their own waiting triggers', () => {
    const s = run(
      newGame(players),
      { type: 'queueTrigger', item: item('a', 'A1') },
      { type: 'queueTrigger', item: item('b', 'B1') },
      { type: 'queueTrigger', item: item('a', 'A2') },
    );
    const a2 = s.pending[2].id;
    const moved = run(s, { type: 'movePending', id: a2, delta: -1 });
    expect(moved.pending.map((i) => i.source)).toEqual(['A2', 'B1', 'A1']);
  });

  it('puts waiting triggers on the stack before a new spell', () => {
    const s = run(
      newGame(players),
      { type: 'queueTrigger', item: item('b', 'Trigger') },
      { type: 'castToStack', item: { ...item('a', 'Spell'), kind: 'spell' } },
    );
    expect(s.stack.map((i) => i.source)).toEqual(['Trigger', 'Spell']);
  });

  it('needs a yes or no to resolve a "may" ability', () => {
    const s = run(newGame(players), { type: 'castToStack', item: item('a', 'Optional', true) });
    expect(run(s, { type: 'resolveTop' })).toBe(s);
    const declined = run(s, { type: 'resolveTop', accept: false });
    expect(declined.stack).toEqual([]);
    expect(declined.log[0]).toContain('chose no');
  });

  it('removes a leaving player\'s stack items and passes the turn', () => {
    const s = run(
      newGame(players),
      { type: 'castToStack', item: item('a', 'Mine') },
      { type: 'castToStack', item: item('b', 'Theirs') },
      { type: 'removePlayer', id: 'a' },
    );
    expect(s.stack.map((i) => i.source)).toEqual(['Theirs']);
    expect(s.activePlayerId).toBe('b');
  });

  it('wraps turns around the table', () => {
    const s = run(newGame(players), { type: 'setActivePlayer', id: 'd' }, { type: 'nextTurn' });
    expect(s.activePlayerId).toBe('a');
    expect(s.turn).toBe(2);
  });
});

describe('undo', () => {
  it('steps back one change at a time', () => {
    let h = initialHistory(newGame(players));
    h = historyReducer(h, { type: 'castToStack', item: item('a', 'One') });
    h = historyReducer(h, { type: 'castToStack', item: item('a', 'Two') });
    h = historyReducer(h, { type: 'undo' });
    expect(h.present.stack.map((i) => i.source)).toEqual(['One']);
    h = historyReducer(h, { type: 'undo' });
    expect(h.present.stack).toEqual([]);
    expect(historyReducer(h, { type: 'undo' })).toBe(h);
  });

  it('does not record actions that change nothing', () => {
    const h = initialHistory(newGame(players));
    expect(historyReducer(h, { type: 'resolveTop' })).toBe(h);
  });
});
