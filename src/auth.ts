import { verify } from "../shared/token";
export type Bindings = Env & { TOKEN_SECRET: string };
export async function authorize(request: Request, env: Bindings) {
  const token =
    request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1] ??
    request.headers.get("Cookie")?.match(/(?:^|; *)session=([^;]+)/)?.[1];
  const identity = token && (await verify(env.TOKEN_SECRET, token));
  if (!identity)
    return Response.json({ error: "Sign in again" }, { status: 401 });
  const { workspace, user } = identity;
  if (!(await env.LIMIT.limit({ key: user })).success)
    return Response.json({ error: "Slow down" }, { status: 429 });
  const member = await env.DIRECTORY.prepare(
    "SELECT role FROM members WHERE workspace_id=? AND user_id=?",
  )
    .bind(workspace, user)
    .first<{ role: string }>();
  if (!member || (request.method !== "GET" && member.role !== "editor"))
    return Response.json({ error: "Access denied" }, { status: 403 });
  return { ...identity, role: member.role };
}
