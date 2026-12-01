# CLAUDE.md

Context for Claude sessions working on MTG Stack Saver. Keep it short and current.

## Last worked on

<!-- Cozmic: edit this freely. Newest first. One or two lines per entry. -->
- 2026-12-01: Added this CLAUDE.md.
- 2026-12-01: First version merged (PR #1): Scryfall lookup and cache, players and turn order,
  APNAP-ordered stack, "may" prompt on resolution, undo, saving in the browser.
- Next up: automatic trigger detection from oracle text.

## Goal

A mobile-friendly web app that tracks the stack in multiplayer Commander games: spells, activated
abilities and especially triggered abilities, so no trigger is forgotten. Cards come from the
Scryfall API. The app should notice every trigger that should fire, warn on "may" triggers, and
follow the Magic stack rules (LIFO, APNAP ordering).

## Stack and commands

React 19 + TypeScript + Vite. Tests with Vitest, lint with oxlint. No backend: state lives in the
browser's localStorage.

```sh
npm install
npm run dev     # local dev server
npm test        # unit tests (Vitest)
npm run lint    # oxlint
npm run build   # type check + production build to dist/
```

The cloud sandbox's network blocks api.scryfall.com, so tests mock Scryfall responses.

## Key files

- `src/game.ts`: game state and rules as a pure reducer (`gameReducer`), plus undo
  (`historyReducer`, 50 steps) and save/load (`mtg-stack-saver:game:v1` in localStorage).
  The header comment lists the Comprehensive Rules it models (405.2, 603.3, 603.3b, 603.5).
- `src/scryfall.ts`: Scryfall client. Requests are queued at least 100 ms apart, cards are cached
  for 7 days, and `abilitiesOf(card)` splits oracle text into one line per ability.
- `src/App.tsx`: all the UI (players, card lookup, waiting triggers, stack, "may" prompt).
- `src/*.test.ts`: tests for the rules and the Scryfall client. Add a test for every rule change.

## How the stack works

- `pending` holds triggers waiting to go on the stack; `stack` is bottom first, top last.
- Committing pending triggers sorts them APNAP: active player's first (so they resolve last),
  then each other player in turn order. Players reorder only their own waiting triggers.
- Each `StackItem` has `kind` (trigger, spell, ability), `controllerId`, `source`, `text`
  and `optional` (the "may" flag).

## Design guesses so far (confirm or change with Cozmic)

- **"May" is a manual flag.** The checkbox is pre-ticked when the ability text contains "may",
  and the player can untick it. Optional items stop on resolution and ask yes or no.
- **Triggers go on the stack before priority.** Casting a spell first commits any waiting
  triggers (rule 117.5), so the new spell lands on top of them.
- **A leaving player's items are removed** from the stack and pending list (rule 800.4a),
  and if they were active the turn passes to the next player in seat order.

## Next steps

1. Auto trigger detection from oracle text ("when", "whenever", "at the beginning of"), with
   the player able to confirm or override each detected trigger.
2. Multiplayer sync, so every player's device shows the same game.

## Working agreements

- Cite the Comprehensive Rules number in a comment when code models a rule.
- Respect Scryfall's API guidelines (rate limit, caching, Accept header).
