# Ageneat documentation

English | [简体中文](../cn/README.md)

These documents describe current behavior and development contracts. For installation and a product overview, see the [project README](../../README.md).

## Start here

| Document | Questions answered |
| --- | --- |
| [Architecture and configuration](architecture.md) | What does each layer own? Where are rules maintained? |
| [Initial organization](initialization.md) | What happens from discovery to completion? |
| [Library](library.md) | How are resources imported, edited, archived, and deleted? |
| [Editing and applying configuration](configuration.md) | How do Agent, Project, and Shared configurations work? |
| [Automation](automation.md) | When are resources discovered, imported, relinked, and managed? |
| [Storage and safety](storage-and-safety.md) | Where are files stored? How are writes validated and recovered? |
| [Agent Adapter development](agent-adapters.md) | How do new Agents declare capabilities and native rules? |
| [API providers, models, and Agent configuration](api-providers-and-models.md) | How do Providers, Keys, Models, and defaults relate? |
| [Development and UI conventions](development.md) | How do you run, validate, and reuse components? |
| [Build, release, and updates](release.md) | How are installers and in-app updates released? |

Read architecture first. Use the Adapter guide when adding an Agent and the API guide when adding a model service.
Before changing file operations, review storage safety and the relevant feature's boundaries.

## References

- [Agent UI configuration example](agent-config.jsonc): reference JSONC, not runtime configuration.
- [Release notes](../releases/): versioned history read directly by the release workflow.
- [Development rules](../../AGENTS.md): naming, architecture, comments, and commits.

## Maintenance rules

- Explain each rule fully in one topic; link to it elsewhere.
- State behavior and scope before data contracts and error boundaries.
- Use short sentences and clear verbs. Use tables for comparisons and execution order for flows.
- Code declarations own defaults, full configuration, and dynamic models. Documentation explains their meaning.
- Do not record per-turn progress, temporary debugging, or one-off test counts.
- Update the relevant topic when behavior or contracts change. Keep historical changes in release notes.
- Keep Chinese and English file names and topics aligned. Update both languages when rules change.
- Write natural, concise English. Preserve actions, conditions, scope, defaults, and exceptions; do not shorten them into ambiguous labels.
