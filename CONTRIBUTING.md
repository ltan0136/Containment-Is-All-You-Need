# Development

Use Node.js 24.24.0 for the reproducible development environment. Install from the lockfile with `npm ci --ignore-scripts`. The application and tests execute TypeScript directly. No build service is required.

1. Reproduce the issue against a temporary stack with `npm run demo` or a targeted test using `node --test tests/recovery.test.ts`.
2. Make a small change with a regression test. Keep fault injection in the test harness. Do not add a “simulate success” switch to any service.
3. Run `npm run format`, `npm run check` and `npm run continuity`. Include `npm run resilience` for changes to admission, availability or recovery. Run the relevant [matched experiments](docs/verification.md) when changing models or peer behavior. TypeScript, Biome and integration tests check different properties.
4. For a policy change, use OPA 1.23.3 and GNU tar on Linux. Format with `opa fmt -w policy`, then run `npm run policy:build` and `npm run policy:verify`. Commit the Rego source, tests, manifest and matching Wasm together.
5. Review `git diff --check` and `git status --short`. Do not publish generated credentials, database files or traces.

## Review criteria

Use the [service commitments](docs/enterprise.md) to explain a new capability. Which service should keep working, what evidence would show a failure, and who retains authority if the controller is unavailable or wrong? Reuse an existing service path where possible. Add a business domain when it tests a missing property that existing paths cannot express. Keep defect fixes and maintenance proportional to their actual scope.

A new profile should name its scope, allowed core operation, narrowly restricted operation, evidence unit and an unaffected control scope. Add both positive and negative tests. For changes to persistence specify the schema migration and retry semantics. For changes to release logic test loss of the first response as well as the success path.

Use private reporting for sensitive issues as described in [SECURITY.md](SECURITY.md).
