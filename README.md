# OBSIDIAN

**Your personal performance system.**

<p align="center"><img src="assets/branding/obsidian-master.png" alt="OBSIDIAN official master artwork" width="360" /></p>

The exact artwork above is the official OBSIDIAN brand master. Platform copies in the mobile and web assets are byte-identical to this file.

OBSIDIAN is a fitness companion for Android, iOS and the web. Use the mobile app in the gym and open the same account from a laptop or desktop browser to review your plan, log training, and monitor progress.

## Product pillars

- **GYM — Train:** workout plans, custom programming, exercise alternatives, warm-ups, live set logging, rest timers, supersets and drop sets.
- **PERFORMANCE — Improve:** progressive-overload guidance, personal records, estimated strength, body-weight history and training analytics.
- **RUN — Track:** Strava-connected running activity imports, shared activity links and running reports.

## Product decisions

| Area | Decision |
|---|---|
| Platforms | Android + iOS + responsive web |
| Planning | Ready-made templates + custom plans |
| Fitness goals | Muscle building, strength, fat loss and general fitness |
| Authentication | Email + Google + Apple (provider setup required) |
| Visual identity | Obsidian black, graphite, champagne gold and warm ivory |

## Technology

- Mobile: React Native, Expo and TypeScript
- Web: React, Vite and TypeScript
- API: Node.js, Express and TypeScript
- Database: PostgreSQL and Prisma
- Distribution: Android APK, iOS TestFlight/App Store, and static web hosting

## Repository layout

```text
apps/mobile       React Native mobile client
apps/web          Responsive laptop / desktop web client
apps/api          Express backend
packages/shared   Shared types and validation
docs              Architecture, status and roadmap
.github           CI and build automation
```

## Web client

The responsive web app includes account sign-in/registration, an overview dashboard, weekly plan view, quick workout logging, training analytics, body-weight history, hydration logging, and Strava activity sync. The web client calls the same user-authenticated API as the mobile app, so both clients use the same account data when pointed at the same deployed API and database.

Local setup and hosting configuration are documented in [Local Development](docs/LOCAL_DEVELOPMENT.md). The static client can be hosted on Vercel or another static host. A production URL is not published yet.

## Current state

The repository contains active mobile, web and API development clients. **OBSIDIAN is not yet a production-ready v1 release.** The Android debug artifact previously generated from the repository does not include the standalone release JavaScript bundle; the Android Actions workflow is being updated to build and verify a standalone release-variant preview APK.

Remaining release work includes production API/database deployment, OAuth provider credentials, full mobile/web device testing, native Strava share receiving, offline-first sync, background reminders/timers, account privacy and deletion workflows, signed production distribution builds, and app-store reviews where applicable.

See:
- [Project status](docs/PROJECT_STATUS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Authentication setup](docs/AUTHENTICATION.md)
- [Strava integration setup](docs/STRAVA.md)
- [Local development](docs/LOCAL_DEVELOPMENT.md)

## Security

Never commit API keys, OAuth secrets, database credentials, signing keys or user tokens. Use environment files locally and deployment secret stores.
