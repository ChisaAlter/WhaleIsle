---
name: dshd-checks
description: Find relevant product, regression-guard and tooling checks in WhaleIsle.
---

# Check entry points

Use [maintenance](../../../docs/maintenance/README.md) for the development and anti-regression workflow.

- Product tests: `npm test`, or a relevant existing test file.
- Build, release and tool tests: `npm run test:tools`.
- Regression-guard invariants (ESLint rule tests, cursor rules, feature index, fork markers, retired doc bloat): `npm run check:guards`.
- Markdown links and heading anchors: `npm run docs:check`.
- Type and lint ratchets: `npm run lint` and `npm run typecheck`.
- Actual UI and installation tools: locate the relevant module in the [handbook](../../../docs/handbook/README.md).
- CI and release: [operations](../../../docs/handbook/modules/release-process.md).
