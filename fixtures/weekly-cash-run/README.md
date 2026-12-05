# weekly-cash-run fixtures

Copied from [weekly-cash-run](https://github.com/pg2342-hub/weekly-cash-run) (same author):

- `weeks/`: the 30 synthetic brand-weeks (fictional brands, bills and notes).
- `run_1.jsonl`: the plan Claude (`claude-opus-5-5`) wrote for each week, recorded once through the API.

The replay agent in `server/agents/cashrun.ts` plays these plans inside a live session, so the
multiplayer layer can be built and tested without model calls.
