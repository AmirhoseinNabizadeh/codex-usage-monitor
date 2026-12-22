import {createServer} from "node:http";
import {createReadStream} from "node:fs";
import {stat} from "node:fs/promises";

const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/analysis.js", ["analysis.js", "text/javascript"]],
  ["/insights.js", ["insights.js", "text/javascript"]],
  ["/controls.js", ["controls.js", "text/javascript"]],
  ["/demo.js", ["demo.js", "text/javascript"]],
  ["/runtime.js", ["runtime.js", "text/javascript"]],
  ["/mark.svg", ["mark.svg", "image/svg+xml"]],
  ["/import-worker.js", ["import-worker.js", "text/javascript"]],
  ["/windows.zip", ["../dist/Codex-Usage-Monitor-Windows.zip", "application/zip"]],
  ["/chatgpt-extension.zip", ["../dist/Taraz-ChatGPT-Prompt-Guard.zip", "application/zip"]],
]);
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "0.0.0.0";
const csp = "default-src 'self'; worker-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Content-Security-Policy",csp);
  res.setHeader("Referrer-Policy","no-referrer");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405,{Allow:"GET, HEAD"}).end();
    return;
  }
  const pathname = req.url.split("?",1)[0];
  if (pathname === "/healthz") {res.writeHead(200,{"Content-Type":"text/plain"}).end("ok");return;}
  const asset = assets.get(pathname);
  if (!asset) {res.writeHead(404).end();return;}
  const [name,mime] = asset;
  try {
    const path = new URL("./web/"+name,import.meta.url);
    const {size} = await stat(path);
    const headers = {"Content-Type": mime, "Content-Length": size, "Cache-Control": "no-cache"};
    if (mime === "application/zip") headers["Content-Disposition"] = 'attachment; filename="'+name.split("/").at(-1)+'"';
    else headers["Content-Type"] += "; charset=utf-8";
    res.writeHead(200,headers);
    if (req.method === "HEAD") res.end();
    else createReadStream(path).on("error",()=>res.destroy()).pipe(res);
  } catch {
    res.writeHead(503).end();
  }
}).listen(port,host,()=>console.log("Token dashboard listening on port "+port));
