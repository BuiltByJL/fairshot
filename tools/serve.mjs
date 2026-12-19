// Local server for both demo sites. Public agent files get CORS so other
// agentic sites can read them (spec 3.3). Only the bridge page may be framed,
// and only by the partner origins the manifest names.
// Usage: node tools/serve.mjs   -> FairShot on :8090, Counselor Desk on :8091
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ics": "text/calendar" };

export function makeServer(siteDir, { frameAncestors = [] } = {}) {
  return http.createServer(async (req, res) => {
    let path;
    try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
    let file;
    if (path.startsWith("/runtime/")) file = join(root, "runtime", normalize(path.slice(9)));
    else if (path === "/js/eligibility.js") file = join(root, "site/js/eligibility.js");
    else if (path === "/styles.css") file = join(root, "site", "styles.css");
    else file = join(root, siteDir, normalize(path === "/" ? "/index.html" : path));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep) || file.includes("..")) { res.writeHead(400).end(); return; }
    try {
      const body = await readFile(file);
      const headers = { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
      if (extname(file) === ".json") headers["Access-Control-Allow-Origin"] = "*";
      headers["Content-Security-Policy"] = path === "/bridge.html" ? `frame-ancestors ${frameAncestors.join(" ") || "'none'"}` : "frame-ancestors 'self'";
      res.writeHead(200, headers).end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(await readFile(join(root, "site/agent-manifest.json"), "utf8"));
  makeServer("site", { frameAncestors: manifest.actions.bridge_origins }).listen(8090, () => console.log("FairShot:       http://localhost:8090"));
  makeServer("peer").listen(8091, () => console.log("Counselor Desk: http://localhost:8091"));
}
