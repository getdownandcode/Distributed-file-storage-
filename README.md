# Distributed file storage

**Design review · Before milestone 1.** This repository currently contains the plan and three editable drafts. There is no runnable app yet.

The goal is to upload a video, interrupt the upload, finish it later and seek through it from another browser. A file is an ordered list of chunks. If two versions share a chunk, the workspace can store those bytes once.

[Development plan](PLAN.md) · [Design decisions and sources](DECISIONS.md)

## 1. Who uses it?

![Two members use the same workspace](docs/diagrams/01-context.svg)

## 2. Where does each piece go?

![Local Cloudflare components](docs/diagrams/02-containers.svg)

## 3. When is an upload safe to show?

The service can show the new version after step 12. If the reply gets lost, retrying the commit should return that same version.

![Upload sequence](docs/diagrams/03-upload-sequence.svg)

The [editable drawings](docs/diagrams/) open in the free Excalidraw editor. Each SVG was exported locally with the open-source Excalidraw library.

Planned demo film — Tears of Steel, (CC) Blender Foundation | [mango.blender.org](https://mango.blender.org/), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The film is separate from this repository.
