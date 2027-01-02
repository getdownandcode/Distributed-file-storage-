import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  cookie,
  setCookie,
  readSession,
  newSession,
  denied,
  ok,
  exchange,
  logout,
} from "./sessions";
import type { Bindings } from "./auth";

async function ownerSession(request: Request, db: D1Database) {
  const session = await readSession(request, db);
  return session?.owner ? session : null;
}

async function begin(r: Request, db: D1Database, register: boolean) {
  const rpID = new URL(r.url).hostname;
  const session = register ? await ownerSession(r, db) : null;
  if (register && !session) return denied();
  const options = session
    ? await generateRegistrationOptions({
        rpName: "File lab",
        rpID,
        userName: session.user + " · " + session.workspace,
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
        attestationType: "none",
        supportedAlgorithmIDs: [-7, -257],
        excludeCredentials: (
          await db
            .prepare(
              "SELECT id FROM passkeys WHERE user_id=? AND workspace_id=?",
            )
            .bind(session.user, session.workspace)
            .all<{ id: string }>()
        ).results,
      })
    : await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
      });
  const id = crypto.randomUUID();
  await db.batch([
    db
      .prepare("DELETE FROM auth_challenges WHERE expires_at<=?")
      .bind(Date.now()),
    db
      .prepare("INSERT INTO auth_challenges VALUES(?,?,?,?,?)")
      .bind(
        id,
        options.challenge,
        register ? "register" : "login",
        session?.id ?? null,
        Date.now() + 120000,
      ),
  ]);
  return setCookie(r, Response.json(options), "challenge", id, 120);
}

async function finish(r: Request, db: D1Database, register: boolean) {
  const id = cookie(r, "challenge");
  if (!id) return denied();
  const row = await db
    .prepare(
      "DELETE FROM auth_challenges WHERE id=? AND action=? AND expires_at>? RETURNING challenge,session_id",
    )
    .bind(id, register ? "register" : "login", Date.now())
    .first<{ challenge: string; session_id: string | null }>();
  if (!row) return denied();
  const { origin, hostname } = new URL(r.url);
  const expected = {
    expectedChallenge: row.challenge,
    expectedOrigin: origin,
    expectedRPID: hostname,
    requireUserVerification: true,
  };
  if (register) {
    const session = await ownerSession(r, db);
    if (!session || session.id !== row.session_id) return denied();
    const response = await r.json<RegistrationResponseJSON>();
    const result = await verifyRegistrationResponse({
      ...expected,
      response,
      supportedAlgorithmIDs: [-7, -257],
    }).catch(() => null);
    if (!result?.verified) return denied();
    const credential = result.registrationInfo.credential;
    const inserted = await db
      .prepare(
        `INSERT OR IGNORE INTO passkeys
 SELECT ?,user_id,workspace_id,?,?,? FROM browser_sessions WHERE id=? AND revoked=0 AND expires_at>? AND owner=1`,
      )
      .bind(
        credential.id,
        credential.publicKey,
        credential.counter,
        Date.now(),
        session.id,
        Date.now(),
      )
      .run();
    return inserted.meta.changes ? ok() : denied();
  }
  const response = await r.json<AuthenticationResponseJSON>();
  if (typeof response?.id !== "string") return denied();
  const key = await db
    .prepare("SELECT * FROM passkeys WHERE id=?")
    .bind(response.id)
    .first<{
      id: string;
      public_key: ArrayBuffer | number[];
      counter: number;
      user_id: string;
      workspace_id: string;
    }>();
  if (!key) return denied();
  const result = await verifyAuthenticationResponse({
    ...expected,
    response,
    credential: {
      id: key.id,
      publicKey: new Uint8Array(key.public_key),
      counter: key.counter,
    },
  }).catch(() => null);
  if (!result?.verified) return denied();
  const update = await db
    .prepare("UPDATE passkeys SET counter=? WHERE id=? AND counter=?")
    .bind(result.authenticationInfo.newCounter, key.id, key.counter)
    .run();
  if (!update.meta.changes) return denied();
  // Check the credential again at insertion in case the owner reset it during verification.
  return newSession(r, db, key.user_id, key.workspace_id, false, key.id);
}

export async function authRoute(r: Request, env: Bindings) {
  const { origin, pathname } = new URL(r.url);
  if (
    r.method !== "POST" ||
    r.headers.get("Origin") !== origin ||
    r.headers.get("Content-Type") !== "application/json"
  )
    return Response.json({ error: "Invalid request" }, { status: 403 });
  if (Number(r.headers.get("Content-Length") ?? Infinity) > 32768)
    return new Response(null, { status: 413 });
  if (
    !(
      await env.LIMIT.limit({
        key: "auth:" + (r.headers.get("CF-Connecting-IP") ?? "local"),
      })
    ).success
  )
    return new Response(null, { status: 429 });
  const db = env.DIRECTORY;
  switch (pathname) {
    case "/auth/exchange":
      return exchange(r, env);
    case "/auth/logout":
      return logout(r, db);
    case "/auth/login/options":
      return begin(r, db, false);
    case "/auth/login/verify":
      return finish(r, db, false);
    case "/auth/register/options":
      return begin(r, db, true);
    case "/auth/register/verify":
      return finish(r, db, true);
    case "/auth/reset": {
      const session = await ownerSession(r, db);
      if (!session) return denied();
      await db.batch([
        db
          .prepare("DELETE FROM passkeys WHERE user_id=? AND workspace_id=?")
          .bind(session.user, session.workspace),
        db
          .prepare(
            "DELETE FROM browser_sessions WHERE user_id=? AND workspace_id=?",
          )
          .bind(session.user, session.workspace),
      ]);
      return setCookie(r, ok(), "session", "", 0);
    }
    default:
      return new Response(null, { status: 404 });
  }
}
