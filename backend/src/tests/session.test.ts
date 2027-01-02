import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createClient, type User } from "@supabase/supabase-js";
import express from "express";
import { createSessionVerifier } from "../services/session-service.js";
import { authenticate, requireRole } from "../middleware/auth.js";

const issuer = "https://test.supabase.co/auth/v1";
const userId = "0de5d97d-7ee6-4321-8b91-17b68a966146";
const sessionId = "d1d28853-659e-42a1-8244-867301e1b689";
const user: User = { id: userId, aud: "authenticated", created_at: "2026-12-17",
  email: "test@example.com", email_confirmed_at: "2026-12-17",
  app_metadata: { provider: "email" }, user_metadata: {} };
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "ES256", kty: "EC", key_ops: ["verify"], ext: true }] };
const client = createClient("https://test.supabase.co", "test-key", {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const verifyClaims = (token: string) => client.auth.getClaims(token, { jwks });

test('MFA enrollment requires a signed aal2 claim and is rechecked for existing aal1 sessions', async () => {
  let enrolled = false;
  let role: 'TUTOR' | 'STUDENT' = 'TUTOR';
  const verify = createSessionVerifier(verifyClaims, async () => ({ user, profile: { id: userId, fullName: 'Test', role, avatarPath: null, bio: null, credentialSummary: null, timeZone: 'Asia/Ho_Chi_Minh' }, hasVerifiedMfa: enrolled }), issuer);
  const firstFactor = token({ aal: 'aal1' });
  assert.equal((await verify(firstFactor)).data.user, user);
  enrolled = true;
  assert.equal((await verify(firstFactor)).data.user, null);
  assert.equal((await verify(token())).data.user, null);
  assert.equal((await verify(token({ aal: 'aal2' }))).data.user, user);
  const forged = token({ aal: 'aal2' }).split('.');
  forged[1] = Buffer.from(JSON.stringify({ aal: 'aal2' })).toString('base64url');
  assert.equal((await verify(forged.join('.'))).data.user, null);
  role = 'STUDENT';
  assert.equal((await verify(firstFactor)).data.user, user);
});

function token(overrides: Record<string, unknown> = {}, key = privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss: issuer, sub: userId, aud: "authenticated",
    role: "authenticated", session_id: sessionId, exp: Math.floor(Date.now() / 1000) + 300,
    ...overrides })).toString("base64url");
  const input = `${header}.${payload}`;
  return `${input}.${sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

test("JWT verifier preserves temporary auth failures without querying the database", async () => {
  for (const error of [{ status: 503 }, { status: 429 }, { status: 0 }, { name: "AuthRetryableFetchError" }]) {
    const verify = createSessionVerifier(async () => ({ data: null, error }), async () => {
      assert.fail("Failed verification must not query the database");
    }, issuer);
    const result = await verify("token");
    assert.equal(result.error, error);
    assert.equal(result.data.user, null);
  }
});

test("verified JWT looks up the exact session and user on every request", async () => {
  let active = true;
  let lookups = 0;
  const verify = createSessionVerifier(verifyClaims, async (sid, uid) => {
    lookups++;
    assert.equal(sid, sessionId);
    assert.equal(uid, userId);
    return active ? user : null;
  }, issuer);
  const jwt = token();
  assert.equal((await verify(jwt)).data.user, user);
  active = false;
  assert.equal((await verify(jwt)).data.user, null);
  assert.equal(lookups, 2);
});

test("invalid signatures, expiry and claims never reach the session database", async () => {
  const otherKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
  const verify = createSessionVerifier(verifyClaims, async () => {
    assert.fail("Invalid JWT must not query the database");
  }, issuer);
  const invalid = ["malformed", token({}, otherKey), token({ exp: 0 }), token({ exp: undefined }),
    token({ iss: "https://other.supabase.co/auth/v1" }), token({ aud: "anon" }),
    token({ role: "service_role" }), token({ sub: "not-a-uuid" }),
    token({ session_id: undefined }), token({ session_id: "not-a-uuid" }),
    token({ nbf: Math.floor(Date.now() / 1000) + 600 })];
  for (const jwt of invalid) {
    const result = await verify(jwt);
    assert.equal(result.data.user, null);
    assert.ok(result.error);
  }
});

test("HTTP session revocation rejects the same JWT and database failures fail closed", async () => {
  let state: "active" | "revoked" | "unavailable" = "active";
  const verify = createSessionVerifier(verifyClaims, async () => {
    if (state === "unavailable") throw new Error("Database unavailable");
    return state === "active" ? user : null;
  }, issuer);
  const app = express();
  app.get("/classes", authenticate(verify, {
    async findUnique() { return { id: userId, fullName: "Tutor", role: "TUTOR" }; },
    async upsert() { assert.fail("Existing profiles must not be recreated"); },
  }), requireRole("TUTOR"), (_req, res) => res.sendStatus(200));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const jwt = token();
    const request = () => fetch(`http://127.0.0.1:${address.port}/classes`, { headers: { Authorization: `Bearer ${jwt}` } });
    assert.equal((await request()).status, 200);
    state = "revoked";
    assert.equal((await request()).status, 401);
    state = "unavailable";
    assert.equal((await request()).status, 503);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
