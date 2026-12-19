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

This repository is being initialized. The feature list and architecture above describe the intended product scope; they do not imply that all modules or integrations are implemented or production-tested yet.

## Security requirements

- Hash passwords with a modern password-hashing algorithm.
- Verify OAuth identity tokens server-side.
- Keep provider secrets and refresh tokens out of the mobile bundle.
- Enforce per-user authorization on all private fitness data.
- Support account deletion and data export.
