import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const read = (path) => readFileSync(path, "utf8");
const documents = [
  ...readdirSync(".").filter((name) => name.endsWith(".md")),
  "docs/SYSTEM_DESIGN.md",
];
let links = 0;
for (const document of documents) {
  for (const [, href] of read(document).matchAll(/\]\(([^)]+)\)/g)) {
    if (href.startsWith("https://")) continue;
    assert.ok(
      existsSync(resolve(dirname(document), href.split("#")[0])),
      document + " links to missing " + href,
    );
    links++;
  }
}
const dir = "docs/diagrams/";
const drawings = readdirSync(dir).filter((name) =>
  name.endsWith(".excalidraw"),
);
assert.equal(drawings.length, 10);
for (const name of drawings) {
  const scene = JSON.parse(read(dir + name));
  const svg = name.replace(".excalidraw", ".svg");
  const preview = read(dir + svg);
  assert.ok(read("docs/SYSTEM_DESIGN.md").includes("diagrams/" + svg));
  assert.equal(scene.type, "excalidraw");
  assert.equal(
    new Set(scene.elements.map((e) => e.id)).size,
    scene.elements.length,
  );
  const labels = scene.elements.filter((e) => e.type === "text");
  for (const label of labels) {
    assert.equal(label.fontFamily, 5);
    assert.ok(preview.includes(label.text), name + " missing " + label.text);
  }
  assert.ok(preview.includes("data:font/woff2"));
  console.log("PASS", name, labels.length, "labels");
}
assert.equal((read("INTERVIEW.md").match(/^### \d+\./gm) ?? []).length, 20);
console.log("PASS", links, "local links and 20 interview questions");
