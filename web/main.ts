import { track, probe, recorded, attemptingResume, dashboard } from "./metrics";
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
track(video);
const tabs = document.querySelectorAll<HTMLButtonElement>("nav button");
tabs.forEach(
  (tab, i) =>
    (tab.onclick = () => {
      tabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      get("#dashboard").hidden = i === 0;
      get("#library").hidden = i === 1;
      if (i === 1) void dashboard();
    }),
);
get("#reload").onclick = dashboard;
const hosted = location.protocol === "https:";
if (hosted) {
  get("#drop p").textContent =
    "Hosted demo · 32 MiB per file · 64 MiB per workspace";
}
if (location.hash) {
  sessionStorage.setItem("token", decodeURIComponent(location.hash.slice(1)));
  history.replaceState(null, "", "/");
}
const token = sessionStorage.getItem("token") ?? "";
if (token)
  document.cookie =
    "session=" +
    token +
    "; Path=/; SameSite=Strict; Max-Age=3600" +
    (hosted ? "; Secure" : "");
async function refresh() {
  const response = await fetch("/files", {
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok) {
    statusLine.textContent = hosted
      ? "Private workspace. Open the link from npm run hosted:link on the owner’s Mac."
      : "Open the private link printed by npm run demo.";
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
        void probe(video.src);
        video
          .play()
          .catch(() => (statusLine.textContent = "Could not play this file."));
        video.scrollIntoView({ block: "center" });
      };
      row.append(play);
    }
    if (editor) {
      const replace = document.createElement("button");
      replace.className = "quiet";
      replace.textContent = "New version";
      replace.onclick = () => {
        const picker = document.createElement("input");
        picker.type = "file";
        picker.onchange = () =>
          void add(picker.files![0], file.id, file.current_version);
        picker.click();
      };
      const remove = document.createElement("button");
      remove.className = "quiet";
      remove.textContent = "Delete";
      remove.onclick = async () => {
        if (!confirm("Delete all versions of " + file.name + "?")) return;
        const r = await fetch("/files/" + file.id, {
          method: "DELETE",
          headers: { Authorization: "Bearer " + token },
        });
        if (!r.ok) statusLine.textContent = "Delete failed";
        else await refresh();
      };
      row.append(replace, remove);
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
async function add(file: File, fileId?: string, baseVersion = 0) {
  if (!file || choose.disabled) return;
  if (hosted && file.size > 32 * 1024 * 1024) {
    statusLine.textContent = "Select a file of 32 MiB or smaller.";
    return;
  }
  choose.disabled = true;
  statusLine.textContent = "Finding chunks…";
  try {
    const start = performance.now();
    const manifest = await hash(file);
    const key = JSON.stringify(["studio", fileId, file.name, manifest.sha256]);
    progress.hidden = false;
    progress.max = file.size || 1;
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved) attemptingResume();
    const result = await upload({
      fileId,
      baseVersion,
      base: "",
      name: file.name,
      token,
      manifest,
      read: ({ offset, size }) =>
        file.slice(offset, offset + size).arrayBuffer(),
      saved,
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
    recorded(result, file.size, performance.now() - start);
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
let editor = false;
const me = await fetch("/me", {
  headers: { Authorization: "Bearer " + token },
});
if (me.ok) {
  const account = (await me.json()) as { user: string; role: string };
  get("#identity").textContent = account.user + " · " + account.role;
  editor = account.role === "editor";
  choose.disabled = !editor;
}
await refresh();
