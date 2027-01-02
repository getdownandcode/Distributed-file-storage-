export { ChunkShard } from "./shards";
import { authRoute } from "./passkeys";
import type { Job } from "./jobs";
import { authorize, type Bindings } from "./auth";
export { WorkspaceDO } from "./workspace";
export default {
  async queue(batch: MessageBatch<Job>, env: Env) {
    for (const message of batch.messages) {
      try {
        const outcome = await env.WORKSPACES.getByName(
          message.body.workspace,
        ).processJob(message.body, batch.queue.endsWith("failed-jobs"));
        if (outcome === "retry") message.retry();
        else message.ack();
      } catch (error) {
        console.error(error);
        message.retry();
      }
    }
  },
  async fetch(request: Request, env: Bindings) {
    const origin = request.headers.get("Origin");
    if (origin && origin !== new URL(request.url).origin)
      return new Response("Cross-origin requests are blocked", { status: 403 });
    const id = crypto.randomUUID();

    const path = new URL(request.url).pathname;
    if (
      request.method !== "GET" &&
      !request.headers.get("Authorization")?.startsWith("Bearer ") &&
      !origin
    )
      return new Response(null, { status: 403 });
    const member = path.startsWith("/auth/")
      ? await authRoute(request, env).catch((error) => {
          if (error instanceof SyntaxError || error instanceof TypeError)
            return Response.json({ error: "Invalid request" }, { status: 400 });
          console.error("Authentication service unavailable", id);
          return Response.json({ error: "Please retry" }, { status: 503 });
        })
      : await authorize(request, env);
    if (path === "/events" && !(member instanceof Response)) {
      if (!origin || request.headers.has("Authorization"))
        return new Response(null, { status: 403 });
      if (
        request.method !== "GET" ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
      )
        return new Response(null, { status: 426 });
      return env.WORKSPACES.getByName(member.workspace).fetch(request);
    }
    const upstream =
      member instanceof Response
        ? member
        : path === "/me" && request.method === "GET"
          ? Response.json(member)
          : await env.WORKSPACES.getByName(member.workspace).fetch(request);
    const response = new Response(upstream.body, upstream);
    response.headers.set("X-Request-ID", id);
    response.headers.set("Cache-Control", "private, no-store");
    console.log(
      JSON.stringify({
        id,
        path,
        method: request.method,
        status: response.status,
      }),
    );
    return response;
  },
};
