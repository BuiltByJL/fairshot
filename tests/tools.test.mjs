import { test, after } from "node:test";
import assert from "node:assert/strict";
import { checkSite } from "../tools/check-site.mjs";
import { makeServer } from "../tools/serve.mjs";
import { root } from "./helpers.mjs";

test("checker passes both local site folders", async () => {
  for (const dir of ["site/", "peer/"]) {
    const r = await checkSite(root + dir);
    assert.ok(r.pass, JSON.stringify(r.results.filter((x) => x.ok === false)));
  }
});

test("served over HTTP: public files have CORS, bridge framing is limited, runtime is served", async () => {
  const server = makeServer("site", { frameAncestors: ["http://localhost:8091"] }).listen(0);
  after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const base = `http://localhost:${server.address().port}/`;
  const r = await checkSite(base);
  assert.ok(r.pass, JSON.stringify(r.results));
  assert.ok(r.results.some((x) => x.check.includes("runtime file is served") && x.ok));
  const bridge = await fetch(base + "bridge.html");
  assert.equal(bridge.headers.get("content-security-policy"), "frame-ancestors http://localhost:8091");
  const page = await fetch(base);
  assert.equal(page.headers.get("access-control-allow-origin"), null, "pages are not opened to other origins, only public JSON");
  assert.equal((await fetch(base + "../../etc/passwd")).status === 200, false);
});

test("checker fails a site with a broken network", async () => {
  const files = { "agent-manifest.json": { networks: [{ name: "x", front_man: "ghost", hocon: "./x.json" }], peer_policy: {}, llm_router: {} }, "x.json": { tools: [{ name: "a", function: { description: "d" }, tools: ["missing"] }] } };
  const fetchFn = async (u) => { const k = u.split("/").pop(); return files[k] ? { ok: true, text: async () => JSON.stringify(files[k]), headers: new Headers({ "access-control-allow-origin": "*" }) } : { ok: false, status: 404 }; };
  const r = await checkSite("https://bad.example/", { fetchFn });
  assert.equal(r.pass, false);
  assert.ok(r.results.some((x) => x.ok === false && /validation/.test(x.check)));
});
