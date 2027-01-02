const indicator = document.querySelector<HTMLElement>("#connection")!;

export function subscribe(
  refresh: () => Promise<void>,
  dashboard: () => Promise<void>,
) {
  let socket: WebSocket | undefined;
  let retry = 1000,
    reconnect = 0,
    update = 0,
    lastPong = 0;
  let files = false;
  const status = (text: string) => {
    indicator.textContent = text;
    indicator.dataset.live = String(text === "Live");
  };
  function sync(includeFiles = true) {
    files ||= includeFiles;
    if (update) return;
    update = window.setTimeout(() => {
      update = 0;
      if (files) void refresh();
      files = false;
      if (!document.querySelector<HTMLElement>("#dashboard")!.hidden)
        void dashboard();
    }, 150);
  }
  function fallback() {
    status("HTTP · 15s");
    reconnect = window.setTimeout(connect, retry);
    retry = Math.min(60000, retry * 2);
  }
  function connect() {
    if (socket) return;
    const url = new URL("/events", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    try {
      socket = new WebSocket(url);
    } catch {
      fallback();
      return;
    }
    const ws = socket;
    const timeout = setTimeout(() => ws.close(), 8000);
    ws.onopen = () => {
      clearTimeout(timeout);
      retry = 1000;
      lastPong = Date.now();
      status("Live");
      sync();
    };
    ws.onmessage = ({ data }) => {
      lastPong = Date.now();
      if (data === "files" || data === "metrics") sync(data === "files");
    };
    ws.onclose = ({ code }) => {
      clearTimeout(timeout);
      if (socket !== ws) return;
      socket = undefined;
      if (code === 4001) {
        location.reload();
        return;
      }
      fallback();
    };
  }
  setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      if (!document.hidden) sync();
      return;
    }
    if (Date.now() - lastPong > 45000) socket.close();
    else if (!document.hidden) socket.send("ping");
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) sync();
  });
  window.addEventListener("online", () => {
    clearTimeout(reconnect);
    connect();
    sync();
  });
  window.addEventListener("pagehide", () => {
    clearTimeout(reconnect);
    socket?.close();
    socket = undefined;
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) connect();
  });
  connect();
}

// A newer HTTP snapshot always wins, even when responses arrive out of order.
export function snapshot<T>(path: string, render: (value: T) => void) {
  let sequence = 0,
    retry = 0;
  return async function load() {
    clearTimeout(retry);
    const request = ++sequence;
    try {
      const response = await fetch(path);
      if (response.status === 401 || response.status === 403) {
        location.reload();
        return;
      }
      if (!response.ok) throw Error();
      const data = (await response.json()) as T;
      if (request === sequence) {
        render(data);
        indicator.removeAttribute("title");
      }
    } catch {
      if (request === sequence) {
        indicator.title = "Refresh failed. Retrying in 15 seconds.";
        retry = window.setTimeout(load, 15000);
      }
    }
  };
}
