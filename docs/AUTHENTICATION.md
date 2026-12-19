# OBSIDIAN Authentication Setup

## Email and password

The API supports email registration, sign-in, sign-out, session restoration and refresh-token rotation.

- Passwords are hashed using bcrypt (cost 12).
- Access tokens are short-lived JWTs (15 minutes).
- Refresh tokens are random, stored only as SHA-256 hashes and rotated on use.
- The mobile app stores tokens with Expo SecureStore (iOS Keychain / Android Keystore).

Configure these API environment variables:

```env
DATABASE_URL=postgresql://...
AUTH_ACCESS_SECRET=<at-least-32-random-characters>
```

Generate a secret with `openssl rand -base64 48`. Never commit real credentials.

## Google Sign-In

The mobile client sends a Google OpenID Connect ID token to `POST /api/v1/auth/google`. The API verifies its signature, issuer, audience and expiry against Google's published JWKS.

1. Create Android and iOS OAuth client IDs in Google Cloud Console.
2. Register the Android package name `com.hardikog.obsidian` and the signing certificate SHA-1 fingerprints for each build certificate.
3. Register the iOS bundle identifier `com.hardikog.obsidian`.
4. Create a web/server OAuth client ID for the backend audience.
5. Set the mobile build variables:
   - `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`
   - `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`
   - `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`
6. Set API variable `GOOGLE_CLIENT_IDS` to a comma-separated list of the exact audiences accepted by your Google project.

The Google IDs are public client identifiers, not client secrets. Do not place a Google client secret in the app binary. Use a custom Expo development build; OAuth redirects cannot be fully exercised inside Expo Go.

## Sign in with Apple

The iOS client uses `expo-apple-authentication` and sends Apple's identity token to `POST /api/v1/auth/apple`. The API verifies the signature, issuer, audience and expiry against Apple's JWKS.

1. Enrol in the Apple Developer Program.
2. Enable Sign in with Apple for the App ID whose bundle identifier is `com.hardikog.obsidian`.
3. Ensure the EAS iOS signing configuration uses the matching App ID and provisioning profile with the Sign in with Apple capability.
4. Set API variable `APPLE_CLIENT_IDS` to the accepted audience identifiers (normally the app bundle ID for native iOS sign-in; include the Services ID only if a web flow is added).

Apple may provide the email and full name only on first authorization. The API links future sign-ins by the stable Apple subject identifier, so it does not require the email claim every time.

The current mobile implementation exposes native Apple sign-in on iOS. Android Apple web sign-in is not implemented yet.

## Production checklist

- Use HTTPS for the API and an explicit CORS allowlist.
- Store all API secrets in the hosting provider's secret manager.
- Configure Google OAuth client IDs and Apple's App ID before enabling provider sign-in.
- Test account creation, provider linking, refresh rotation, revocation and deletion.
- Do not log raw passwords, ID tokens or refresh tokens.
