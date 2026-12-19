# OBSIDIAN Technical Architecture

## Product

OBSIDIAN is a premium personal fitness companion for Android and iOS. It combines gym programming, live workout tracking, training analytics, and running activity imports.

## Monorepo

```text
obsidian/
├── apps/
│   ├── mobile/       # Expo + React Native + TypeScript
│   └── api/          # Express REST API
├── packages/
│   └── shared/       # Shared schemas and types
├── docs/
└── .github/workflows/
```

## Mobile application

- Expo and React Native with TypeScript
- Expo Router for navigation
- NativeWind for styling
- Reanimated for motion
- SecureStore for sensitive client-side session material
- SQLite/local persistence for offline workout capture (implementation milestone)
- EAS Build for Android and iOS builds

## Backend

- Node.js + Express + TypeScript
- REST API with request validation
- Prisma ORM and PostgreSQL
- Argon2id password hashing
- Short-lived access tokens and rotating refresh sessions
- Server-side verification for Google and Apple identity tokens

## Core domain

- User and fitness profile
- Exercise catalogue and muscle mapping
- Workout plan, plan days and planned exercises
- Workout sessions, exercise logs and set logs
- Body measurements and weight history
- Hydration records
- Strava athlete connection and imported activities

## Security boundaries

1. Every private API query must be scoped to the authenticated user.
2. OAuth provider tokens and secrets must never be embedded in the mobile application.
3. Refresh tokens must be rotated and revocable.
4. Validate all incoming data at the API boundary.
5. Provide account deletion and personal-data export.
6. Use TLS in deployed environments and keep secrets in deployment secret stores.

## Delivery

- CI: lint, typecheck, tests and Prisma validation
- Android: internal APK through EAS Build; signed production builds for release
- iOS: EAS Build and TestFlight/App Store distribution
- GitHub Releases: attach Android APK and release notes

## Integration notes

Strava imports require each user to authorize the app. Shared activity URLs alone do not grant access to private activity details. Native share handling and provider approval/configuration must be implemented and tested separately.
