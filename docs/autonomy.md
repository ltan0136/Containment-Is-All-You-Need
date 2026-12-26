# Bounded autonomous response

Run against a local synthetic lab. Automatic proposals are disabled by default. To allow one retail scope, start the stack and the separate agent in different terminals.

```sh
npm start -- --autonomy store-A17
npm run agent -- store-A17 --watch
```

Omit `--watch` for a single cycle. Stop the agent to stop its proposals. Restart the gateway without the flag to prevent new grants even if a proposer is still running. Existing grants expire on their original schedule. This local profile assumes a trusted OS, database and wall clock. The Compose profile leaves autonomy disabled.

The agent reads only the analyst and proposer files. Its default five-second polling loop obtains counts, asks the [local planner](analysis.md) for advice and may submit a request to tighten one rolling window. It cannot choose the operation, duration, ceiling or a new authority. The gateway never loads the trained models. For every new proposal it checks all of the following under the same SQLite write lock.

- The token is dedicated to proposals and the scope matches the explicit opt-in.
- The timestamp is no more than three seconds old and not in the future. This input is untrusted. The gateway independently reconstructs the observation from committed operations and requires exact equality.
- No existing hold covers the scope. At least three jobs have committed. Either one reference had at least three jobs or at least eight references were used. Job or unit pressure is at least half the normal ceiling and neither is exhausted.
- At least 60 seconds have passed since the last grant **across all scopes**. A grant lasts 15 seconds. Duplicate IDs return the same receipt with the original expiry. A changed payload for an existing ID is rejected.

A grant keeps 75% of both rolling ceilings, rounded up. Previously used headroom counts against the new ceilings. Every sensitive write is still subject to the single-job bound, cumulative bound and durable holds. No core action is on this path. An unavailable model adds no restrictions. A compromised proposer can still inconvenience users under genuine pressure, once a minute. The deterministic checks bound its authority even if every recommendation is wrong.

Gateway schema v6 adds persistent decisions. The executor can read the current temporary cap through the budgets endpoint. The proposal ID and HTTP outcome are available to local auditors. A timeout alone cannot establish whether a grant committed. Loss of trust in the host, database or time source requires operational intervention.

Run `node --test tests/autonomy.test.ts` for live credential checks, concurrent grants, restarts, controller absence and a real decision. The exact expiry and replay boundaries are checked against a separate in-memory SQLite database using explicit times.
