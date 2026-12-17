// A plain static file server that behaves like a simple static host (for example
// GitHub Pages: every file gets Access-Control-Allow-Origin: *, no special routes).
// Used to test dist/ exactly as it will be hosted.
// Usage: node tools/static-serve.mjs dist/fairshot 8190
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".md": "text/markdown; charset=utf-8" };

export function staticServer(dir) {
  const base = resolve(dir);
  return http.createServer(async (req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return res.writeHead(400).end(); }
    let file = join(base, normalize(p));
    if (file !== base && !file.startsWith(base + sep)) return res.writeHead(400).end();
    try { if ((await stat(file)).isDirectory()) file = join(file, "index.html"); const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }).end(body);
    } catch { res.writeHead(404, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" }).end("not found"); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, port] = process.argv.slice(2);
  staticServer(dir).listen(Number(port), () => console.log(`${dir} on http://localhost:${port}`));
}
