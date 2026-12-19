# Local Development

## Requirements

- Node.js 22
- pnpm 10
- Docker Desktop (for PostgreSQL)
- Android Studio / Xcode for native builds (Xcode is macOS-only)

## Start the API and database

From the repository root:

```bash
cp apps/api/.env.example apps/api/.env
docker compose -f infrastructure/docker-compose.yml up --build
```

The local compose stack starts PostgreSQL and the API. For local development only, the API container syncs the Prisma schema and seeds the exercise catalogue at startup. The API health endpoint is:

```text
http://localhost:4000/health
```

For a physical phone, `localhost` points to the phone, not your development computer. Set `EXPO_PUBLIC_API_URL` to the computer's LAN IP and ensure both devices are on the same network.

## Start the mobile app

```bash
pnpm install
cp apps/mobile/.env.example apps/mobile/.env
```

Edit `apps/mobile/.env`:
- Set `EXPO_PUBLIC_API_URL` to your API's reachable URL.
- Add Google Android, iOS and web client IDs if Google sign-in is configured.

Then run:

```bash
pnpm dev:mobile
```

Google and Apple native authentication require a custom development build and provider configuration. Expo Go is not sufficient for end-to-end provider sign-in.

## Useful commands

```bash
pnpm typecheck
pnpm --filter @obsidian/api db:generate
pnpm --filter @obsidian/api db:push
pnpm --filter @obsidian/api db:seed
pnpm --filter @obsidian/api build
```

The Compose credentials are for local development only. Replace all secrets and passwords before deploying anywhere.
