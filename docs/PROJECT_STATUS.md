# OBSIDIAN — Project Status

OBSIDIAN is a cross-platform fitness companion for Android, iOS and laptop/desktop browsers.

## Product decisions

- Platforms: Android, iOS and responsive web
- Workout planning: ready-made templates and custom plans
- Fitness goals: muscle building, strength, fat loss and general fitness
- Authentication: email/password, Google and Apple (provider configuration required)

## Current repository components

- Mobile: Expo / React Native application
- Web: responsive React / Vite workspace with account access, overview, plan view, quick set logging, analytics, body-weight, hydration and Strava activity screens
- API: Express routes for authentication, profiles, plans, workout sessions, metrics and Strava
- Data: PostgreSQL and Prisma schema

## Important build status

- The previously published Android Actions artifact was produced with Gradle `assembleDebug`. That debug APK tries to load JavaScript from Metro and is not suitable for standalone installation.
- The Android workflow has now been changed to build the release variant and verify that `assets/index.android.bundle` exists inside the APK before uploading a new standalone preview artifact.
- GitHub CI has been extended to typecheck and build the web workspace.

A successful workflow run is still required to confirm the new Android and web builds. The new web source is in the repository, but it is not yet hosted at a public production URL.

## Shared account data

The web client calls the existing user-authenticated API routes for plans, workout sessions, training analytics, body weight, hydration and Strava activity. Mobile and web can display the same records when both are configured to use the same deployed API and PostgreSQL database. The API must allow the deployed web origin through `CORS_ORIGIN`.

## Remaining release work

- Deploy the API and PostgreSQL database with production secrets and backups.
- Deploy the web client and set its `VITE_API_URL` to the production API.
- Set the API `CORS_ORIGIN` allowlist to the production web origin and required mobile origins.
- Configure Google, Apple and Strava provider credentials.
- Complete Android and iOS real-device acceptance testing.
- Complete native Strava share receiving for Android and iOS.
- Finish offline-first synchronization and reliable background reminders/timers.
- Complete account deletion, privacy/data export, monitoring and security review.
- Create signed Android production and iOS distribution builds, then complete store review where applicable.

## Security requirements

- Hash passwords with a modern password-hashing algorithm.
- Verify OAuth identity tokens server-side.
- Keep provider secrets and Strava refresh tokens out of mobile/web bundles.
- Enforce per-user authorization on all private fitness data.
- Support account deletion and data export.
