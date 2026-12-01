// Game state for a multiplayer Commander stack.
//
// Rules this models (Magic Comprehensive Rules):
//  - 405.2  The stack is last in, first out: the newest object resolves first.
//  - 603.3  Triggered abilities wait until a player would next receive priority,
//           then go on the stack. Here they wait in `pending` until committed.
//  - 603.3b When several players have triggers waiting, they go on the stack in
//           APNAP order: the active player puts all of theirs on first (in any order
//           they choose), then each other player in turn order. So the active
//           player's triggers end up at the bottom and resolve last.
//  - 603.5  "You may" triggers go on the stack regardless; the choice is made when
//           the ability resolves. The app asks at resolution time.

export type StackItemKind = 'trigger' | 'spell' | 'ability';

export interface Player {
  id: string;
  name: string;
}

export interface StackItem {
  id: string;
  kind: StackItemKind;
  controllerId: string;
  /** Card the item comes from, e.g. "Rhystic Study". */
  source: string;
  /** The ability or spell text, e.g. the oracle line that triggered. */
  text: string;
  /** True for "you may" style abilities: the controller chooses on resolution. */
  optional: boolean;
  imageUrl?: string;
  scryfallUri?: string;
}

export interface GameState {
  players: Player[]; // seating order = turn order
  activePlayerId: string | null;
  turn: number;
  /** Bottom of the stack first; the last element is the top. */
  stack: StackItem[];
  /** Triggers waiting to be put on the stack, in each controller's chosen order. */
  pending: StackItem[];
  log: string[];
}

export interface History {
  past: GameState[];
  present: GameState;
}

export type Action =
  | { type: 'addPlayer'; id: string; name: string }
  | { type: 'removePlayer'; id: string }
  | { type: 'renamePlayer'; id: string; name: string }
  | { type: 'movePlayer'; id: string; delta: -1 | 1 }
  | { type: 'setActivePlayer'; id: string }
  | { type: 'nextTurn' }
  | { type: 'queueTrigger'; item: StackItem }
  | { type: 'movePending'; id: string; delta: -1 | 1 }
  | { type: 'removePending'; id: string }
  | { type: 'commitPending' }
  | { type: 'castToStack'; item: StackItem }
  | { type: 'moveStackItem'; id: string; delta: -1 | 1 }
  | { type: 'removeStackItem'; id: string }
  | { type: 'resolveTop'; accept?: boolean }
  | { type: 'clearStack' }
  | { type: 'undo' }
  | { type: 'reset' };

const MAX_UNDO = 50;
const MAX_LOG = 200;

export function newGame(players: Player[] = []): GameState {
  return {
    players,
    activePlayerId: players[0]?.id ?? null,
    turn: 1,
    stack: [],
    pending: [],
    log: [],
  };
}

export function initialHistory(state: GameState = newGame()): History {
  return { past: [], present: state };
}

export function playerName(state: GameState, id: string): string {
  return state.players.find((p) => p.id === id)?.name ?? 'Unknown player';
}

/** Players starting from the active player, going around the table in turn order. */
export function apnapOrder(state: GameState): Player[] {
  const { players, activePlayerId } = state;
  const start = Math.max(0, players.findIndex((p) => p.id === activePlayerId));
  return [...players.slice(start), ...players.slice(0, start)];
}

/**
 * Order waiting triggers for the stack: the active player's first, then each other
 * player in turn order, keeping each player's own chosen order. The first item
 * returned goes on the stack first (so it resolves last).
 */
export function apnapSort(state: GameState, items: StackItem[]): StackItem[] {
  const rank = new Map(apnapOrder(state).map((p, i) => [p.id, i]));
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ra = rank.get(a.item.controllerId) ?? Infinity;
      const rb = rank.get(b.item.controllerId) ?? Infinity;
      return ra - rb || a.index - b.index;
    })
    .map(({ item }) => item);
}

function describe(state: GameState, item: StackItem): string {
  const may = item.optional ? ' (may)' : '';
  return `${playerName(state, item.controllerId)}'s ${item.source}${may}`;
}

function withLog(state: GameState, ...lines: string[]): GameState {
  return { ...state, log: [...lines.reverse(), ...state.log].slice(0, MAX_LOG) };
}

/** Swap an item with its neighbor, optionally only among items matching `sameGroup`. */
function shift<T extends { id: string }>(
  list: T[],
  id: string,
  delta: -1 | 1,
  sameGroup: (a: T, b: T) => boolean = () => true,
): T[] {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return list;
  let j = i + delta;
  while (j >= 0 && j < list.length && !sameGroup(list[i], list[j])) j += delta;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

function commit(state: GameState): GameState {
  if (state.pending.length === 0) return state;
  const ordered = apnapSort(state, state.pending);
  return withLog(
    { ...state, stack: [...state.stack, ...ordered], pending: [] },
    `Put ${ordered.length} trigger${ordered.length === 1 ? '' : 's'} on the stack in APNAP order`,
  );
}

/** Apply one action to the game (no undo handling). Returns the same object if nothing changed. */
export function gameReducer(state: GameState, action: Exclude<Action, { type: 'undo' }>): GameState {
  switch (action.type) {
    case 'addPlayer': {
      const name = action.name.trim();
      if (!name) return state;
      const players = [...state.players, { id: action.id, name }];
      return withLog(
        { ...state, players, activePlayerId: state.activePlayerId ?? action.id },
        `${name} joined`,
      );
    }
    case 'removePlayer': {
      const idx = state.players.findIndex((p) => p.id === action.id);
      if (idx < 0) return state;
      const players = state.players.filter((p) => p.id !== action.id);
      let activePlayerId = state.activePlayerId;
      if (activePlayerId === action.id) {
        // The turn passes to the next player in turn order.
        activePlayerId = players.length ? players[idx % players.length].id : null;
      }
      // 800.4a: when a player leaves, objects they control on the stack leave too.
      const keep = (i: StackItem) => i.controllerId !== action.id;
      return withLog(
        {
          ...state,
          players,
          activePlayerId,
          stack: state.stack.filter(keep),
          pending: state.pending.filter(keep),
        },
        `${state.players[idx].name} left the game`,
      );
    }
    case 'renamePlayer': {
      const name = action.name.trim();
      if (!name) return state;
      return {
        ...state,
        players: state.players.map((p) => (p.id === action.id ? { ...p, name } : p)),
      };
    }
    case 'movePlayer':
      return { ...state, players: shift(state.players, action.id, action.delta) };
    case 'setActivePlayer':
      if (!state.players.some((p) => p.id === action.id)) return state;
      return withLog(
        { ...state, activePlayerId: action.id },
        `${playerName(state, action.id)} is now the active player`,
      );
    case 'nextTurn': {
      if (state.players.length === 0) return state;
      const order = apnapOrder(state);
      const next = order[1] ?? order[0];
      return withLog(
        { ...state, activePlayerId: next.id, turn: state.turn + 1 },
        `Turn ${state.turn + 1}: ${next.name}`,
      );
    }
    case 'queueTrigger':
      return withLog(
        { ...state, pending: [...state.pending, action.item] },
        `Triggered: ${describe(state, action.item)}`,
      );
    case 'movePending':
      return {
        ...state,
        pending: shift(state.pending, action.id, action.delta, (a, b) => a.controllerId === b.controllerId),
      };
    case 'removePending':
      return { ...state, pending: state.pending.filter((i) => i.id !== action.id) };
    case 'commitPending':
      return commit(state);
    case 'castToStack': {
      // 117.5: waiting triggers go on the stack before anyone gets priority to cast.
      const s = commit(state);
      return withLog(
        { ...s, stack: [...s.stack, action.item] },
        `Added to stack: ${describe(s, action.item)}`,
      );
    }
    case 'moveStackItem':
      return { ...state, stack: shift(state.stack, action.id, action.delta) };
    case 'removeStackItem': {
      const item = state.stack.find((i) => i.id === action.id);
      if (!item) return state;
      return withLog(
        { ...state, stack: state.stack.filter((i) => i.id !== action.id) },
        `Removed from stack: ${describe(state, item)}`,
      );
    }
    case 'resolveTop': {
      const top = state.stack[state.stack.length - 1];
      if (!top) return state;
      // An optional ability needs its controller's yes or no before it resolves.
      if (top.optional && action.accept === undefined) return state;
      const outcome = top.optional ? (action.accept ? ' (chose yes)' : ' (chose no)') : '';
      return withLog(
        { ...state, stack: state.stack.slice(0, -1) },
        `Resolved: ${describe(state, top)}${outcome}`,
      );
    }
    case 'clearStack':
      return withLog({ ...state, stack: [], pending: [] }, 'Cleared the stack');
    case 'reset':
      return newGame(state.players);
  }
}

/** Reducer with undo: every change saves the previous state. */
export function historyReducer(history: History, action: Action): History {
  if (action.type === 'undo') {
    if (history.past.length === 0) return history;
    return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1] };
  }
  const next = gameReducer(history.present, action);
  if (next === history.present) return history;
  return { past: [...history.past, history.present].slice(-MAX_UNDO), present: next };
}

// ---- Saving between sessions ----

const SAVE_KEY = 'mtg-stack-saver:game:v1';

export function loadHistory(store: Pick<Storage, 'getItem'> | undefined): History | null {
  try {
    const text = store?.getItem(SAVE_KEY);
    if (!text) return null;
    const parsed = JSON.parse(text) as History;
    if (!parsed?.present || !Array.isArray(parsed.present.stack) || !Array.isArray(parsed.past)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveHistory(store: Pick<Storage, 'setItem'> | undefined, history: History): void {
  try {
    store?.setItem(SAVE_KEY, JSON.stringify(history));
  } catch {
    // Storage blocked or full: the game keeps working, it just won't survive a reload.
  }
}
