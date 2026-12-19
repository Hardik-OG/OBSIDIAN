import { createRemoteJWKSet, jwtVerify } from "jose";

const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const APPLE_JWKS = createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"));

function configuredAudiences(variable: string): string[] {
  return (process.env[variable] ?? "").split(",").map((value) => value.trim()).filter(Boolean);
}

export type VerifiedIdentity = {
  provider: "GOOGLE" | "APPLE";
  subject: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
};

export async function verifyGoogleIdentity(identityToken: string): Promise<VerifiedIdentity> {
  const audiences = configuredAudiences("GOOGLE_CLIENT_IDS");
  if (!audiences.length) throw new Error("GOOGLE_SIGN_IN_NOT_CONFIGURED");

  const { payload } = await jwtVerify(identityToken, GOOGLE_JWKS, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: audiences,
  });
  if (typeof payload.sub !== "string") throw new Error("INVALID_GOOGLE_SUBJECT");

  return {
    provider: "GOOGLE",
    subject: payload.sub,
    email: typeof payload.email === "string" ? payload.email.toLowerCase() : null,
    emailVerified: payload.email_verified === true || payload.email_verified === "true",
    displayName: typeof payload.name === "string" ? payload.name : null,
  };
}

export async function verifyAppleIdentity(identityToken: string): Promise<VerifiedIdentity> {
  const audiences = configuredAudiences("APPLE_CLIENT_IDS");
  if (!audiences.length) throw new Error("APPLE_SIGN_IN_NOT_CONFIGURED");

  const { payload } = await jwtVerify(identityToken, APPLE_JWKS, {
    issuer: "https://appleid.apple.com",
    audience: audiences,
  });
  if (typeof payload.sub !== "string") throw new Error("INVALID_APPLE_SUBJECT");

  return {
    provider: "APPLE",
    subject: payload.sub,
    email: typeof payload.email === "string" ? payload.email.toLowerCase() : null,
    emailVerified: payload.email_verified === true || payload.email_verified === "true",
    displayName: null,
  };
}
