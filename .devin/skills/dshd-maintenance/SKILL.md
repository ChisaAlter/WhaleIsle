---
name: dshd-maintenance
description: Find WhaleIsle code, product knowledge, anti-regression guards and upstream differences.
---

# Maintenance entry points

The [maintenance guide](../../../docs/maintenance/README.md) owns the current development and [bug anti-regression workflow](../../../docs/maintenance/README.md#bug-修复防回归闭环).

Use [feature notes](../../../docs/features/README.md) for shipped behavior invariants, the [handbook](../../../docs/handbook/README.md) for code and architecture, [GLOSSARY.md](../../../GLOSSARY.md) for domain vocabulary, and the upstream section of the maintenance guide for integration. Update the responsible facts when they change, and lock every bug fix with an ESLint rule, behavior test, or `harness-desktop-forks` marker.
