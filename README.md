# OBSIDIAN

**Your personal performance system.**

OBSIDIAN is a premium fitness companion for Android and iOS, designed to bring gym programming, live workout tracking, training progress and running activity reports into one focused experience.

## Product pillars

- **GYM — Train:** workout plans, custom programming, exercise alternatives, warm-ups, live set logging, rest timers, supersets and drop sets.
- **PERFORMANCE — Improve:** progressive-overload guidance, personal records, estimated strength, body-weight history and training analytics.
- **RUN — Track:** Strava-connected running activity imports, shared activity links and running reports.

## Product decisions

| Area | Decision |
|---|---|
| Platforms | Android + iOS |
| Planning | Ready-made templates + custom plans |
| Fitness goals | Muscle building, strength, fat loss and general fitness |
| Authentication | Email + Google + Apple |
| Visual identity | Obsidian black, graphite, champagne gold and warm ivory |

## Technology direction

- Mobile: React Native, Expo and TypeScript
- API: Node.js, Express and TypeScript
- Database: PostgreSQL and Prisma
- Shared validation: TypeScript schemas
- Build and distribution: Expo EAS, Android APK, iOS TestFlight/App Store

## Repository layout

```text
apps/mobile       React Native mobile client
apps/api          Express backend
packages/shared   Shared types and validation
docs              Architecture, status and roadmap
.github           CI and release automation
```

## Current state

This repository is in its foundation stage. Product scope and architecture are documented, but the complete app is not yet production-ready. Authentication providers, workout functionality, integrations, offline synchronization and native builds require implementation and verification.

See:
- [Project status](docs/PROJECT_STATUS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)

## Development

Prerequisites and exact commands will be finalized with the initial verified build pipeline. Start with the architecture and roadmap documents before configuring provider credentials.

## Security

Never commit real API keys, OAuth secrets, database credentials, signing keys or user tokens. Use local environment files and deployment secret stores.