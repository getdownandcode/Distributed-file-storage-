import { readSession } from "./sessions";
import { verify } from "../shared/token";
export type Bindings = Env & { TOKEN_SECRET: string; FILE_LIMIT?: RateLimit };
export async function authorize(request: Request, env: Bindings) {
  const auth = request.headers.get("Authorization");
  const token = auth?.match(/^Bearer (.+)$/)?.[1];
  const identity = auth
    ? token && (await verify(env.TOKEN_SECRET, token))
    : await readSession(request, env.DIRECTORY);
  if (!identity)
    return Response.json({ error: "Sign in again" }, { status: 401 });
  const { workspace, user } = identity;
  if (!(await (env.FILE_LIMIT ?? env.LIMIT).limit({ key: user })).success)
    return Response.json({ error: "Slow down" }, { status: 429 });
  const member = await env.DIRECTORY.prepare(
    "SELECT role FROM members WHERE workspace_id=? AND user_id=?",
  )
    .bind(workspace, user)
    .first<{ role: string }>();
  if (!member || (request.method !== "GET" && member.role !== "editor"))
    return Response.json({ error: "Access denied" }, { status: 403 });
  return {
    user,
    workspace,
    role: member.role,
    ...("owner" in identity && identity.owner ? { owner: true } : {}),
  };
}
