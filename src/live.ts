import { readSession } from "./sessions";

// The socket carries invalidations only. All data still goes through the HTTP API.
export class WorkspaceEvents {
  private lastProgress = 0;
  constructor(
    private ctx: DurableObjectState,
    private db: D1Database,
  ) {}

  async subscribe(request: Request) {
    const session = await readSession(request, this.db);
    if (!session || session.workspace !== this.ctx.id.name)
      return new Response(null, { status: 401 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
    this.ctx.acceptWebSocket(server, [session.id]);
    return new Response(null, { status: 101, webSocket: client });
  }

  progress() {
    if (Date.now() - this.lastProgress < 3000) return;
    this.lastProgress = Date.now();
    this.notify("metrics");
  }

  notify(topic: "files" | "metrics") {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    // Delivery failures must never roll back a successful file operation.
    const ids = new Set(sockets.map((ws) => this.ctx.getTags(ws)[0]));
    for (const id of ids)
      this.ctx.waitUntil(
        this.deliver(id, topic).catch(() => {
          for (const ws of this.ctx.getWebSockets(id))
            ws.close(1011, "Reconnect");
        }),
      );
  }

  private async deliver(id: string, topic: string) {
    const active = await this.db
      .prepare(
        `SELECT 1 FROM browser_sessions s
      JOIN members m USING(workspace_id,user_id)
      WHERE s.id=? AND s.workspace_id=? AND s.revoked=0 AND s.expires_at>?`,
      )
      .bind(id, this.ctx.id.name, Date.now())
      .first();
    for (const ws of this.ctx.getWebSockets(id)) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (active) ws.send(topic);
      else ws.close(4001, "Sign in again");
    }
  }
}
