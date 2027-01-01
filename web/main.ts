import { upload } from "../shared/upload";
import type { Manifest } from "../shared/chunk";
const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const choose = get<HTMLButtonElement>("#choose");
const input = get<HTMLInputElement>("input");
const statusLine = get("output");
const progress = get<HTMLProgressElement>("progress");
const drop = get("#drop");
const video = get<HTMLVideoElement>("video");
if (location.hash) {
  sessionStorage.setItem("token", decodeURIComponent(location.hash.slice(1)));
  history.replaceState(null, "", "/");
}
const token = sessionStorage.getItem("token") ?? "";
if (token)
  document.cookie =
    "session=" + token + "; Path=/; SameSite=Strict; Max-Age=3600";
async function refresh() {
  const response = await fetch("/files", {
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok) {
    statusLine.textContent = "Open the private link printed by npm run demo.";
    return;
  }
  const files = (await response.json()) as {
    id: string;
    name: string;
    current_version: number;
  }[];
  const list = get("#files");
  list.replaceChildren();
  if (!files.length) list.innerHTML = '<div class="row">No files yet</div>';
  for (const file of files) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = "<strong></strong><span></span>";
    row.children[0].textContent = file.name;
    row.children[1].textContent = "v" + file.current_version;
    if (/\.mp4$/i.test(file.name)) {
      const play = document.createElement("button");
      play.className = "quiet";
      play.textContent = "Play";
      play.onclick = () => {
        get("article").hidden = false;
        get("#title").textContent = file.name;
        video.src = "/files/" + file.id + "/content";
        video
          .play()
          .catch(() => (statusLine.textContent = "Could not play this file."));
        video.scrollIntoView({ block: "center" });
      };
      row.append(play);
    }
    list.append(row);
  }
}
function hash(file: File) {
  return new Promise<Manifest>((resolve, reject) => {
    const worker = new Worker(new URL("./hash.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      data.error ? reject(Error(data.error)) : resolve(data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(Error(e.message));
    };
    worker.postMessage(file);
  });
}
async function add(file: File) {
  if (!file || choose.disabled) return;
  choose.disabled = true;
  statusLine.textContent = "Finding chunks…";
  try {
    const manifest = await hash(file);
    const key = JSON.stringify(["studio", file.name, manifest.sha256]);
    progress.hidden = false;
    progress.max = file.size || 1;
    const result = await upload({
      base: "",
      name: file.name,
      token,
      manifest,
      read: ({ offset, size }) =>
        file.slice(offset, offset + size).arrayBuffer(),
      saved: JSON.parse(localStorage.getItem(key) ?? "null"),
      save: (value) =>
        value
          ? localStorage.setItem(key, JSON.stringify(value))
          : localStorage.removeItem(key),
      progress: (bytes) => {
        progress.value = bytes;
        statusLine.textContent =
          Math.round((bytes / progress.max) * 100) + "% · " + file.name;
      },
    });
    statusLine.textContent =
      "Saved " +
      file.name +
      " · " +
      (result.sent / 1048576).toFixed(2) +
      " MiB uploaded";
    await refresh();
  } catch (error) {
    statusLine.textContent = String(error).slice(0, 180);
  } finally {
    progress.hidden = true;
    choose.disabled = false;
    input.value = "";
  }
}
choose.onclick = () => input.click();
input.onchange = () => void add(input.files![0]);
drop.ondragover = (e) => {
  e.preventDefault();
  drop.classList.add("active");
};
drop.ondragleave = () => drop.classList.remove("active");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove("active");
  void add(e.dataTransfer!.files[0]);
};
get("#refresh").onclick = refresh;
const me = await fetch("/me", {
  headers: { Authorization: "Bearer " + token },
});
if (me.ok) {
  const account = (await me.json()) as { user: string; role: string };
  get("#identity").textContent = account.user + " · " + account.role;
  choose.disabled = account.role !== "editor";
}
await refresh();
