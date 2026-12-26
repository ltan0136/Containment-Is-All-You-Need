## Outcome

Which service or control must survive, and what changes for it during disruption? For maintenance, describe the defect or regression prevented.

## Checks

- [ ] Ran `npm run check` and recorded any failures.
- [ ] Verified a permitted request and a denied request if changing enforcement.
- [ ] Rebuilt and verified the Wasm module if changing policy.
- [ ] Kept tokens, local stores and private traces out of the diff.

## Operational evidence

For changes to service or control paths, describe what completed, what stayed pending, the effect on unaffected work, and the evidence still missing. Explain any change in authority.

## Recovery

Describe how an in-flight incident behaves after the change, including retry and restart.
