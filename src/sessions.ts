import type { Bindings } from "./auth";
import { checkLink } from "../shared/token";
import { base64url } from "jose";

export const denied = () =>
  Response.json({ error: "Sign in again" }, { status: 401 });
export const ok = () => Response.json({ ok: true });
type Session = { user: string; workspace: string; owner: number; id: string };
const secure = (r: Request) => new URL(r.url).protocol === "https:";
function cookieName(r: Request, name: string) {
  return (secure(r) ? "__Host-" : "local-") + "lab-" + name;
}
export function cookie(r: Request, name: string) {
  const prefix = cookieName(r, name) + "=";
  return r.headers
    .get("Cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
}
export function setCookie(
  r: Request,
  response: Response,
  name: string,
  value: string,
  seconds: number,
) {
  response.headers.append(
    "Set-Cookie",
    cookieName(r, name) +
      "=" +
      value +
      "; Path=/; SameSite=Strict; HttpOnly; Max-Age=" +
      seconds +
      (secure(r) ? "; Secure" : ""),
  );
  return response;
}
async function sessionID(value: string) {
  return base64url.encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  );
}
export async function readSession(r: Request, db: D1Database) {
  const value = cookie(r, "session");
  if (!value) return null;
  return db
    .prepare(
      `SELECT id,user_id AS user,workspace_id AS workspace,owner FROM browser_sessions
 WHERE id=? AND expires_at>? AND revoked=0`,
    )
    .bind(await sessionID(value), Date.now())
    .first<Session>();
}
export async function newSession(
  r: Request,
  db: D1Database,
  user: string,
  workspace: string,
  owner = false,
  credentialId: string | null = null,
) {
  const value = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const id = await sessionID(value);
  const now = Date.now();
  const result = await db
    .prepare(
      `INSERT INTO browser_sessions(id,user_id,workspace_id,owner,expires_at)
 SELECT ?,user_id,workspace_id,?,? FROM members WHERE user_id=? AND workspace_id=?
 AND (? IS NULL OR EXISTS (SELECT 1 FROM passkeys WHERE id=? AND user_id=members.user_id AND workspace_id=members.workspace_id))`,
    )
    .bind(
      id,
      owner ? 1 : 0,
      now + 3600000,
      user,
      workspace,
      credentialId,
      credentialId,
    )
    .run();
  if (!result.meta.changes) return denied();
  await db.batch(
    ["browser_sessions", "used_links", "auth_challenges"].map((table) =>
      db.prepare("DELETE FROM " + table + " WHERE expires_at<=?").bind(now),
    ),
  );
  return setCookie(r, ok(), "session", value, 3600);
}
export async function exchange(r: Request, env: Bindings) {
  const { token } = await r.json<{ token: string }>();
  const link = await checkLink(env.TOKEN_SECRET, token);
  if (!link) return denied();
  const db = env.DIRECTORY;
  // Only one concurrent request can claim this link ID.
  const used = await db
    .prepare("INSERT OR IGNORE INTO used_links VALUES(?,?)")
    .bind(link.id, link.expires)
    .run();
  if (!used.meta.changes) return denied();
  const previous = await readSession(r, db);
  if (previous)
    await db
      .prepare("DELETE FROM browser_sessions WHERE id=?")
      .bind(previous.id)
      .run();
  return newSession(r, db, link.user, link.workspace, link.owner);
}
export async function logout(r: Request, db: D1Database) {
  const session = await readSession(r, db);
  if (session)
    await db
      .prepare("DELETE FROM browser_sessions WHERE id=?")
      .bind(session.id)
      .run();
  return setCookie(r, ok(), "session", "", 0);
}
