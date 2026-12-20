# Android releases

OBSIDIAN Android releases are built from a versioned Git tag. The release workflow verifies the APK and creates a GitHub **draft**; it does not make a release public automatically. A verified draft can be published only by a manual workflow dispatch after the device acceptance variable is set to the exact tag.

## Release build

- Application ID: `com.hardikog.obsidian`.
- Version name: the semantic version in the tag, such as `v1.2.3`.
- Version code: the Android Release workflow run number. Failed and draft-only runs consume a number; a later distributed build therefore has a greater code.
- The generated Gradle configuration builds a single APK containing the configured Android ABIs (`armeabi-v7a`, `arm64-v8a`, `x86`, and `x86_64`). The workflow inspects the APK and names it `OBSIDIAN-vX.Y.Z-universal.apk` only when all configured ABIs are present. It supports an arm64-only name if the generated APK contains only `arm64-v8a`; other compositions fail verification.
- Minimum Android API level is read from the built APK and included in release notes.
- A SHA-256 `SHA256SUMS` asset accompanies the APK.

Normal pushes to `main` do not create releases. Pushing a `v*` tag or manually dispatching **OBSIDIAN Android GitHub Release** builds and verifies the selected source commit. Both paths create a draft. A manual dispatch with `publish_release: true` publishes an existing draft only; it does not build or replace its assets.

## Persistent signing key setup

The existing Android preview workflow uses Expo's generated debug signing fallback. It is suitable only for preview builds and must not be used to distribute upgradeable public releases. The release workflow requires a persistent upload keystore and fails before building when any required secret is absent. Never create a new keystore for each release.

Create one keystore on a trusted computer and keep encrypted offline backups:

```text
keytool -genkeypair -v -keystore obsidian-upload.jks -alias obsidian-upload -keyalg RSA -keysize 4096 -validity 10000
```

Add these **repository Actions secrets** under **Settings → Secrets and variables → Actions**:

- `ANDROID_KEYSTORE_BASE64` — base64 encoding of the keystore file.
- `ANDROID_KEYSTORE_PASSWORD` — store password.
- `ANDROID_KEY_ALIAS` — alias used when creating the key.
- `ANDROID_KEY_PASSWORD` — key password.

The values are consumed only in the Android build job and are not written to the repository or printed in logs. Keep the same keystore and alias for every release; replacing them prevents existing installations from accepting updates signed by the new key.

## Device acceptance and public publishing

After installing a draft APK, verify login and registration, workout tracking, app restart, Android share targets, imported activity history, and an in-place update over the previous distributed build. Test at least one supported arm64 device; test 32-bit ARM or emulator targets if those are part of the intended audience.

When the exact release tag has passed acceptance, set the repository Actions variable `OBSIDIAN_ANDROID_DEVICE_TESTED_VERSION` to that tag (including the `v`, for example `v1.2.3`). Then manually dispatch the workflow from `main`, enter the existing draft version, and select `publish_release: true`. The workflow checks the variable and verifies the draft checksum before publishing. Stable releases are explicitly marked latest; prerelease versions remain marked as prereleases and are not latest.

## Download and install

After publication, users can open [OBSIDIAN Releases](https://github.com/Hardik-OG/OBSIDIAN/releases), download the APK and `SHA256SUMS`, verify the checksum, then open the APK on Android. Android may ask them to allow installs from the app or browser used to open the file. The APK is distributed directly as a Release asset; users do not need to download an Actions artifact ZIP.

Before public distribution, confirm that all four signing secrets are configured and complete device acceptance. Until then, the existing 14-day Android preview artifact remains the preview distribution path.
