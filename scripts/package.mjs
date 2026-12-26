import {mkdir, readFile, writeFile} from "node:fs/promises";
import {zipSync} from "fflate";

const root = new URL("../",import.meta.url);
const windows = [
  "monitor.py","manage_codex.py","Start Codex Monitor.cmd","README.md","WORKFLOW.md","THIRD_PARTY_NOTICES.md",
  "web/index.html","web/app.js","web/analysis.js","web/insights.js","web/controls.js","web/demo.js",
  "web/style.css","web/mark.svg","web/runtime.js","web/import-worker.js",
];
const extension = ["manifest.json","bootstrap.js","meter.js","meter.css","options.html","options.js"];
async function buildZip(filename, entries) {
  const archive=Object.fromEntries(await Promise.all(entries.map(async ([name,file])=>
    [name,new Uint8Array(await readFile(new URL(file,root)))]
  )));
  await writeFile(new URL("dist/"+filename,root),zipSync(archive,{level:6}));
}
await mkdir(new URL("dist/",root),{recursive:true});
await Promise.all([
  buildZip("Codex-Usage-Monitor-Windows.zip",windows.map(file=>["Codex Usage Monitor/"+file,file])),
  buildZip("Taraz-ChatGPT-Prompt-Guard.zip",[
    ...extension.map(file=>["Taraz ChatGPT Prompt Guard/"+file,"extension/"+file]),
    ["Taraz ChatGPT Prompt Guard/THIRD_PARTY_NOTICES.md","THIRD_PARTY_NOTICES.md"],
  ]),
]);
