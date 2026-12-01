import { useEffect, useReducer, useRef, useState } from 'react';
import {
  apnapOrder,
  historyReducer,
  initialHistory,
  loadHistory,
  playerName,
  saveHistory,
  type Action,
  type GameState,
  type StackItem,
  type StackItemKind,
} from './game';
import { abilitiesOf, ScryfallClient, type Card } from './scryfall';

const storage = typeof localStorage === 'undefined' ? undefined : localStorage;
const scryfall = new ScryfallClient({ store: storage });
const newId = () => crypto.randomUUID();

// A light hint only: real trigger detection from oracle text comes later.
const looksOptional = (text: string) => /\bmay\b/i.test(text);

export default function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => loadHistory(storage) ?? initialHistory());
  const game = history.present;

  useEffect(() => saveHistory(storage, history), [history]);

  return (
    <div className="app">
      <header className="topbar">
        <h1>Stack Saver</h1>
        <div className="topbar-actions">
          <button onClick={() => dispatch({ type: 'undo' })} disabled={history.past.length === 0}>
            Undo
          </button>
          <button
            className="subtle"
            onClick={() => {
              if (confirm('Start a new game? Players stay, the stack and log are cleared.')) dispatch({ type: 'reset' });
            }}
          >
            New game
          </button>
        </div>
      </header>

      <Players game={game} dispatch={dispatch} />
      <StackView game={game} dispatch={dispatch} />
      <Pending game={game} dispatch={dispatch} />
      <AddItem game={game} dispatch={dispatch} />
      <Log game={game} />
    </div>
  );
}

type Props = { game: GameState; dispatch: (a: Action) => void };

function Players({ game, dispatch }: Props) {
  const [name, setName] = useState('');
  const active = game.players.find((p) => p.id === game.activePlayerId);
  return (
    <section>
      <div className="section-head">
        <h2>
          Turn {game.turn}
          {active && <span className="muted"> · {active.name}</span>}
        </h2>
        <button onClick={() => dispatch({ type: 'nextTurn' })} disabled={game.players.length < 2}>
          Next turn
        </button>
      </div>
      <ol className="players">
        {game.players.map((p) => (
          <li key={p.id} className={p.id === game.activePlayerId ? 'active' : ''}>
            <button
              className="player-name"
              title="Make this the active player"
              onClick={() => dispatch({ type: 'setActivePlayer', id: p.id })}
            >
              {p.name}
            </button>
            <span className="row-tools">
              <button aria-label="Move earlier in turn order" onClick={() => dispatch({ type: 'movePlayer', id: p.id, delta: -1 })}>↑</button>
              <button aria-label="Move later in turn order" onClick={() => dispatch({ type: 'movePlayer', id: p.id, delta: 1 })}>↓</button>
              <button
                aria-label={`Remove ${p.name}`}
                onClick={() => {
                  if (confirm(`Remove ${p.name}? Their items leave the stack too.`)) dispatch({ type: 'removePlayer', id: p.id });
                }}
              >
                ✕
              </button>
            </span>
          </li>
        ))}
      </ol>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          dispatch({ type: 'addPlayer', id: newId(), name });
          setName('');
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Add player (in turn order)" />
        <button type="submit" disabled={!name.trim()}>Add</button>
      </form>
    </section>
  );
}

function StackView({ game, dispatch }: Props) {
  const top = game.stack[game.stack.length - 1];
  const items = [...game.stack].reverse(); // top first
  return (
    <section className="stack-section">
      <div className="section-head">
        <h2>Stack <span className="muted">({game.stack.length})</span></h2>
        {game.stack.length > 0 && (
          <button className="subtle" onClick={() => dispatch({ type: 'clearStack' })}>Clear</button>
        )}
      </div>
      {game.pending.length > 0 && (
        <p className="notice">
          {game.pending.length} trigger{game.pending.length === 1 ? ' is' : 's are'} waiting. Put them on the stack before anyone gets priority.
        </p>
      )}
      {items.length === 0 ? (
        <p className="muted empty">The stack is empty.</p>
      ) : (
        <ol className="stack">
          {items.map((item, i) => (
            <li key={item.id} className={`stack-item ${item.optional ? 'may' : ''} ${i === 0 ? 'top' : ''}`}>
              <ItemBody game={game} item={item} />
              {i === 0 && top && (
                <ResolveControls game={game} item={top} dispatch={dispatch} />
              )}
              <span className="row-tools">
                <button aria-label="Move toward top" onClick={() => dispatch({ type: 'moveStackItem', id: item.id, delta: 1 })}>↑</button>
                <button aria-label="Move toward bottom" onClick={() => dispatch({ type: 'moveStackItem', id: item.id, delta: -1 })}>↓</button>
                <button aria-label="Remove (countered or fizzled)" onClick={() => dispatch({ type: 'removeStackItem', id: item.id })}>✕</button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function ResolveControls({ game, item, dispatch }: Props & { item: StackItem }) {
  if (!item.optional) {
    return <button className="primary" onClick={() => dispatch({ type: 'resolveTop' })}>Resolve</button>;
  }
  return (
    <div className="may-prompt" role="alert">
      <strong>“May” ability:</strong> ask {playerName(game, item.controllerId)} whether they use it.
      <div className="may-buttons">
        <button className="primary" onClick={() => dispatch({ type: 'resolveTop', accept: true })}>Yes, resolve it</button>
        <button onClick={() => dispatch({ type: 'resolveTop', accept: false })}>No, skip it</button>
      </div>
    </div>
  );
}

function ItemBody({ game, item }: { game: GameState; item: StackItem }) {
  return (
    <div className="item-body">
      <div className="item-title">
        <span className={`kind kind-${item.kind}`}>{item.kind}</span>
        {item.scryfallUri ? (
          <a href={item.scryfallUri} target="_blank" rel="noreferrer">{item.source}</a>
        ) : (
          <span>{item.source}</span>
        )}
        {item.optional && <span className="may-badge">MAY</span>}
      </div>
      <div className="muted small">{playerName(game, item.controllerId)}</div>
      {item.text && <p className="item-text">{item.text}</p>}
    </div>
  );
}

function Pending({ game, dispatch }: Props) {
  if (game.pending.length === 0) return null;
  const groups = apnapOrder(game)
    .map((p) => ({ player: p, items: game.pending.filter((i) => i.controllerId === p.id) }))
    .filter((g) => g.items.length > 0);
  return (
    <section className="pending-section">
      <div className="section-head">
        <h2>Waiting triggers</h2>
        <button className="primary" onClick={() => dispatch({ type: 'commitPending' })}>Put on stack</button>
      </div>
      <p className="muted small">
        APNAP order: the active player's triggers go on first and resolve last. Each player orders their own.
      </p>
      {groups.map(({ player, items }) => (
        <div key={player.id} className="pending-group">
          <h3>
            {player.name}
            {player.id === game.activePlayerId && <span className="muted"> (active)</span>}
          </h3>
          <ol>
            {items.map((item, idx) => (
              <li key={item.id} className={`stack-item ${item.optional ? 'may' : ''}`}>
                <ItemBody game={game} item={item} />
                <span className="muted small">{idx === 0 ? 'goes on first' : `then #${idx + 1}`}</span>
                <span className="row-tools">
                  <button aria-label="Earlier" onClick={() => dispatch({ type: 'movePending', id: item.id, delta: -1 })}>↑</button>
                  <button aria-label="Later" onClick={() => dispatch({ type: 'movePending', id: item.id, delta: 1 })}>↓</button>
                  <button aria-label="Remove" onClick={() => dispatch({ type: 'removePending', id: item.id })}>✕</button>
                </span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

function AddItem({ game, dispatch }: Props) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [card, setCard] = useState<Card | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState('');
  const [text, setText] = useState('');
  const [kind, setKind] = useState<StackItemKind>('trigger');
  const [optional, setOptional] = useState(false);
  const [controllerId, setControllerId] = useState('');
  const recent = scryfall.cachedCards().slice(0, 8);
  const debounce = useRef<number | undefined>(undefined);

  const controller = game.players.some((p) => p.id === controllerId) ? controllerId : game.activePlayerId ?? '';

  const onQuery = (value: string) => {
    setQuery(value);
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => {
      scryfall.autocomplete(value).then(setSuggestions, () => setSuggestions([]));
    }, 250);
  };

  const lookUp = async (name: string) => {
    if (!name.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const c = await scryfall.getCardByName(name);
      setCard(c);
      setQuery(c.name);
      setSource(c.name);
      const first = abilitiesOf(c)[0] ?? '';
      pickText(first);
      setKind(/\binstant\b|\bsorcery\b/i.test(c.typeLine) ? 'spell' : 'trigger');
    } catch (e) {
      setCard(null);
      setError(e instanceof Error ? e.message : 'Lookup failed');
    } finally {
      setLoading(false);
    }
  };

  const pickText = (t: string) => {
    setText(t);
    setOptional(looksOptional(t));
  };

  const build = (): StackItem => ({
    id: newId(),
    kind,
    controllerId: controller,
    source: source.trim() || 'Unnamed',
    text: text.trim(),
    optional,
    imageUrl: card?.name === source ? card.imageUrl : undefined,
    scryfallUri: card?.name === source ? card.scryfallUri : undefined,
  });

  const canAdd = !!controller && (source.trim() || text.trim());

  return (
    <section>
      <h2>Add to the stack</h2>
      {game.players.length === 0 && <p className="notice">Add players first.</p>}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          lookUp(query);
        }}
      >
        <input
          list="card-suggestions"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Card name (Scryfall)"
          autoComplete="off"
        />
        <datalist id="card-suggestions">
          {suggestions.map((s) => <option key={s} value={s} />)}
        </datalist>
        <button type="submit" disabled={loading || !query.trim()}>{loading ? '…' : 'Look up'}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {recent.length > 0 && (
        <div className="chips">
          <span className="muted small">Saved cards:</span>
          {recent.map((c) => (
            <button key={c.id} className="chip" onClick={() => lookUp(c.name)}>{c.name}</button>
          ))}
        </div>
      )}

      {card && (
        <div className="card-preview">
          {card.imageUrl && <img src={card.imageUrl} alt={card.name} loading="lazy" />}
          <div>
            <div className="item-title">
              <a href={card.scryfallUri} target="_blank" rel="noreferrer">{card.name}</a>
              <span className="muted small">{card.manaCost}</span>
            </div>
            <div className="muted small">{card.typeLine}</div>
            <p className="muted small">Tap the ability that is going on the stack:</p>
            <ul className="abilities">
              {abilitiesOf(card).map((line, i) => (
                <li key={i}>
                  <button className={line === text ? 'ability picked' : 'ability'} onClick={() => pickText(line)}>
                    {line}
                    {looksOptional(line) && <span className="may-badge">MAY</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="form-grid">
        <label>
          Source
          <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Card or effect name" />
        </label>
        <label>
          Controller
          <select value={controller} onChange={(e) => setControllerId(e.target.value)}>
            {game.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>
          Type
          <select value={kind} onChange={(e) => setKind(e.target.value as StackItemKind)}>
            <option value="trigger">Triggered ability</option>
            <option value="ability">Activated ability</option>
            <option value="spell">Spell</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={optional} onChange={(e) => setOptional(e.target.checked)} />
          “May” ability (ask on resolution)
        </label>
        <label className="wide">
          Text
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} />
        </label>
      </div>
      <div className="button-row">
        <button
          disabled={!canAdd || kind !== 'trigger'}
          title="Triggers wait here, then go on the stack together in APNAP order"
          onClick={() => dispatch({ type: 'queueTrigger', item: build() })}
        >
          Add as waiting trigger
        </button>
        <button className="primary" disabled={!canAdd} onClick={() => dispatch({ type: 'castToStack', item: build() })}>
          Put on stack now
        </button>
      </div>
    </section>
  );
}

function Log({ game }: { game: GameState }) {
  if (game.log.length === 0) return null;
  return (
    <section>
      <details>
        <summary>Game log ({game.log.length})</summary>
        <ol className="log">
          {game.log.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      </details>
    </section>
  );
}
