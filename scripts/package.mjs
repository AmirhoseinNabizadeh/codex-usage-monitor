import {mkdir, readFile, writeFile} from "node:fs/promises";
import {zipSync} from "fflate";

const root = new URL("../",import.meta.url);
const files = [
  "monitor.py","Start Codex Monitor.cmd","README.md","WORKFLOW.md","THIRD_PARTY_NOTICES.md",
  "web/index.html","web/app.js","web/analysis.js","web/insights.js","web/style.css","web/mark.svg","web/runtime.js","web/import-worker.js",
];
const archive = Object.fromEntries(await Promise.all(files.map(async file =>
  ["Codex Usage Monitor/"+file, new Uint8Array(await readFile(new URL(file,root)))]
)));
await mkdir(new URL("dist/",root),{recursive:true});
await writeFile(new URL("dist/Codex-Usage-Monitor-Windows.zip",root),zipSync(archive,{level:6}));
