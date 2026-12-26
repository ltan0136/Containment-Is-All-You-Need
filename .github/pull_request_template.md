## Outcome

Describe the behavior that changed and the failure mode addressed.

## Checks

- [ ] Ran `npm run check` and recorded any failures.
- [ ] Verified a permitted request and a denied request if changing enforcement.
- [ ] Rebuilt and verified the Wasm module if changing policy.
- [ ] Kept tokens, local stores and private traces out of the diff.

## Recovery

Describe how an in-flight incident behaves after the change, including retry and restart.
