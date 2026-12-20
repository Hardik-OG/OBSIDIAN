# OBSIDIAN — Project Status

OBSIDIAN is a cross-platform fitness companion for Android and iOS.

## Product decisions

- Platforms: Android and iOS
- Workout planning: ready-made templates and fully custom plans
- Fitness goals: muscle building, strength, fat loss, and general fitness
- Authentication: email/password, Google, and Apple

## Planned modules

- Fitness profile and onboarding
- Exercise library with muscle groups and alternatives
- Weekly workout planner
- Live workout logging with sets, reps, load, rest timers, supersets, and drop sets
- Warm-up assistant and progressive-overload recommendations
- Personal records, estimated strength, body-weight tracking, and training analytics
- Hydration logging and reminders
- Strava activity import and running reports
- Offline workout capture and cloud synchronization

## Architecture direction

- Mobile: React Native, Expo, TypeScript
- API: Node.js, Express, TypeScript
- Data: PostgreSQL and Prisma
- Shared contracts: TypeScript schemas
- Distribution: Android APK and iOS builds through a managed release pipeline

## Current status

Latest verified commit: `a0e946584a67a647f726c376b4bd4d252f215807` (20 Dec 2026).

- GitHub CI: passed. Workspace typecheck, Prisma schema sync, API build, and authenticated API smoke tests all succeeded.
- Android preview: passed. Expo prebuild and Gradle `assembleDebug` completed, and the debug APK artifact was uploaded.
- APK artifact: [obsidian-android-debug-apk](https://github.com/Hardik-OG/OBSIDIAN/actions/runs/50575788263) (GitHub Actions artifact, retained for 14 days).

This is a successful **development preview build**, not a production release. A debug APK is not Play Store-ready and does not prove all integrations work with live provider credentials.

### Remaining release blockers

- Configure production API URL and OAuth credentials in GitHub Actions / deployment secrets.
- Deploy and secure the production API and PostgreSQL database.
- Complete Android and iOS real-device acceptance testing.
- Complete native Strava share receiving (Android share intent and iOS Share Extension).
- Finish offline-first synchronization and reliable background reminders/timers.
- Complete account deletion, privacy/data export, monitoring, and security review.
- Create signed Android release and iOS distribution builds, then complete store review where applicable.

## Security requirements

- Hash passwords with a modern password-hashing algorithm.
- Verify OAuth identity tokens server-side.
- Keep provider secrets and refresh tokens out of the mobile bundle.
- Enforce per-user authorization on all private fitness data.
- Support account deletion and data export.
