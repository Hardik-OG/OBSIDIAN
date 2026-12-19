# OBSIDIAN Roadmap

## Milestone 0 — Foundation
- [x] Product scope and platform decisions
- [x] Initial repository documentation
- [ ] Verify install, lint, typecheck and test commands
- [ ] CI green on GitHub

## Milestone 1 — Identity and onboarding
- [x] Email registration and login (API + mobile flow; provider-configured deployment still required)
- [x] Google ID-token API verification and mobile OAuth flow scaffold (OAuth client IDs required)
- [x] Native Apple Sign-In UI and API token verification (Apple Developer capability required)
- [ ] Secure session refresh and logout
- [x] Fitness profile onboarding
- [ ] Account deletion and data export

## Milestone 2 — Training
- [ ] Exercise library and muscle mapping
- [ ] Ready-made workout templates
- [ ] Custom workout-plan builder
- [x] Account-backed weekly plan APIs and mobile plan view
- [x] Live workout timer and account-backed set logging
- [ ] Rest and session timers
- [ ] Supersets, drop sets and warm-up sets
- [ ] Exercise substitutions

## Milestone 3 — Performance
- [ ] Progressive-overload recommendations
- [ ] Personal records and estimated 1RM
- [x] Body-weight logging and history API
- [x] Weekly volume and estimated strength-record API/UI
- [ ] Recovery-aware schedule adjustments

## Milestone 4 — Lifestyle and running
- [x] Hydration logging and history API (background reminders still pending)
- [x] Strava OAuth, token encryption, sync and URL import API (credentials/review required)
- [ ] Native Strava share-to-app receiving for Android and iOS
- [ ] Running history and weekly report

## Milestone 5 — Production
- [ ] Offline-first workout storage and conflict-safe sync
- [ ] Security review and authorization tests
- [ ] Accessibility and device testing
- [ ] Android internal APK
- [ ] iOS TestFlight build
- [ ] GitHub release automation

> A checked item indicates a planning or repository artifact exists; it does not imply a production feature has shipped.