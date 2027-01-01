import { statfsSync } from "node:fs";
import { execFileSync } from "node:child_process";
const { bavail, bsize } = statfsSync(".");
const used =
  Number(execFileSync("du", ["-sk", "."]).toString().split(/\s/)[0]) * 1024;
const extra = Number(process.argv[2] ?? 100000000);
console.log("Workspace bytes", used, "Free bytes", bavail * bsize);
if (used + extra >= 1e10 || bavail * bsize <= extra)
  throw Error("Insufficient disk budget");
