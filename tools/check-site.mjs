// Open conformance checker for agentic websites (community tool).
// Checks the public files the Open Agentic Web MVP spec asks for:
// agent-manifest.json -> each network's resolved JSON -> validation, links.json,
// CORS on public files, and the runtime file. Works on a URL or a local folder.
// Usage: node tools/check-site.mjs http://localhost:8090/   |   node tools/check-site.mjs site/
import { readFile } from "node:fs/promises";
import { validateNetwork } from "../runtime/validate.js";

export async function checkSite(target, { fetchFn = globalThis.fetch } = {}) {
  const isUrl = /^https?:\/\//.test(target);
  const base = isUrl ? (target.endsWith("/") ? target : target + "/") : (target.endsWith("/") ? target : target + "/");
  const results = [];
  const add = (ok, check, detail = "") => results.push({ ok, check, detail });
  async function load(rel) {
    if (isUrl) {
      const res = await fetchFn(new URL(rel, base).href, { headers: { Origin: "https://checker.invalid" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { text: await res.text(), cors: res.headers.get("access-control-allow-origin") };
    }
    return { text: await readFile(base + rel.replace(/^\.\//, ""), "utf8"), cors: "n/a (local folder)" };
  }
  let manifest;
  try {
    const m = await load("agent-manifest.json");
    manifest = JSON.parse(m.text);
    add(true, "agent-manifest.json is public JSON");
    add(!isUrl || m.cors === "*" || !!m.cors, "agent-manifest.json allows cross-origin reads (CORS)", `Access-Control-Allow-Origin: ${m.cors}`);
  } catch (e) {
    add(false, "agent-manifest.json is public JSON", e.message);
    return summarize(results);
  }
  const nets = Array.isArray(manifest.networks) ? manifest.networks : [];
  add(nets.length > 0, "manifest lists at least one network");
  add(!!manifest.llm_router || !!manifest.llm_router?.byok_router, "manifest has llm_router metadata");
  add(!!manifest.peer_policy || Array.isArray(manifest.allowed_peers), "manifest has a peer policy");
  for (const n of nets) {
    const label = `network "${n.name}"`;
    if (!n.name || !n.front_man || !n.hocon) { add(false, `${label} has name, front_man and hocon`); continue; }
    try {
      const def = await load(n.hocon);
      const net = JSON.parse(def.text);
      add(true, `${label} definition is public JSON`, n.hocon);
      add(!isUrl || !!def.cors, `${label} definition allows cross-origin reads (CORS)`, `Access-Control-Allow-Origin: ${def.cors}`);
      const v = validateNetwork(net, n.front_man);
      add(v.ok, `${label} passes validation`, v.errors.join("; "));
      const agents = [...v.byName.values()].filter((t) => t.function !== undefined).length;
      add(agents >= 1, `${label} has agents`, `${agents} agent(s)`);
    } catch (e) {
      add(false, `${label} definition is public JSON`, e.message);
    }
  }
  try { const l = await load("links.json"); JSON.parse(l.text); add(true, "links.json is public JSON"); add(!isUrl || !!l.cors, "links.json allows cross-origin reads (CORS)", `Access-Control-Allow-Origin: ${l.cors}`); }
  catch (e) { add(false, "links.json is public JSON (peer link map)", e.message); }
  try { await load("runtime/engine.js"); add(true, "runtime file is served", "runtime/engine.js"); }
  catch { add(null, "runtime file at runtime/engine.js", "not found here; your runtime may live elsewhere"); }
  return summarize(results);
}

function summarize(results) {
  return { pass: results.every((r) => r.ok !== false), results };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const target = process.argv[2] || "site/";
  const r = await checkSite(target);
  for (const x of r.results) console.log(`${x.ok === true ? "PASS" : x.ok === false ? "FAIL" : "NOTE"}  ${x.check}${x.detail ? "  (" + x.detail + ")" : ""}`);
  console.log(r.pass ? "\nRESULT: looks conforming on the checks above" : "\nRESULT: fix the FAIL lines");
  process.exit(r.pass ? 0 : 1);
}
