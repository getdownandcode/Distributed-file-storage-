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
    const member = await authorize(request, env);
    const path = new URL(request.url).pathname;
    const upstream =
      member instanceof Response
        ? member
        : path === "/me" && request.method === "GET"
          ? Response.json(member)
          : await env.WORKSPACES.getByName(member.workspace).fetch(request);
    const response = new Response(upstream.body, upstream);
    response.headers.set("X-Request-ID", id);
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
