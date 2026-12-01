# MTG-Stack-Saver
The goal of this is to remember triggered events and have them stack proportionately.

A mobile-friendly web app for multiplayer Commander games that tracks the stack:
spells, activated abilities and triggered abilities, in the order the rules say.

## What it does today

- **Players and turn order.** Add players in seating order, pick the active player, pass the turn.
- **Card lookup.** Search Scryfall by card name (with autocomplete), then tap the ability that is
  going on the stack. Looked-up cards are saved in the browser for 7 days.
- **Waiting triggers and APNAP.** Triggers wait until you put them on the stack. Then the active
  player's triggers go on first, followed by each other player in turn order (rule 603.3b), so the
  active player's resolve last. Each player can reorder their own.
- **The stack.** Last in, first out. Resolve the top item, reorder or remove items (countered, fizzled).
- **"May" warnings.** Abilities marked "may" stop on resolution and ask their controller yes or no.
- **Undo** (up to 50 steps) and **saving between sessions** in the browser's local storage.

Not yet: detecting triggers from oracle text automatically, and syncing a game between devices.

## Run it

```sh
npm install
npm run dev     # local dev server
npm test        # unit tests
npm run build   # production build in dist/
```

## Code map

- `src/game.ts`: game state and rules (stack, APNAP ordering, undo, saving).
- `src/scryfall.ts`: Scryfall client with a request queue (at least 100 ms apart) and local cache.
- `src/App.tsx`: the user interface.

Card data comes from [Scryfall](https://scryfall.com/docs/api). This app is unofficial Fan Content
and is not approved or endorsed by Wizards of the Coast.
