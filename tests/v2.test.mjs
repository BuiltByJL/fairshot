import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAICompatible, readStream } from "../runtime/llm.js";
import { createRuntime, peerToolName } from "../runtime/engine.js";
import { demoModel } from "../runtime/demo-model.js";
import { createSiteActions } from "../site/site-actions.js";
import { createCounselorActions } from "../peer/site-actions.js";
import { build } from "../tools/build.mjs";
import { staticServer } from "../tools/static-serve.mjs";
import { checkSite } from "../tools/check-site.mjs";
import { readJson, scripted, toolCall, say } from "./helpers.mjs";

const sse = (events) => new ReadableStream({
  start(c) {
    const enc = new TextEncoder();
    // split across chunk borders on purpose
    const text = events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
    for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7)));
    c.close();
  },
});

test("streaming: text pieces arrive in order and tool calls in pieces are joined", async () => {
  const pieces = [];
  const out = await readStream(sse([
    { choices: [{ delta: { content: "Hel" } }] },
    { choices: [{ delta: { content: "lo" } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "website_get_", arguments: "{\"i" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "plan", arguments: "d\":1}" } }] } }] },
    "[DONE]",
  ]), (p) => pieces.push(p));
  assert.deepEqual(pieces, ["Hel", "lo"]);
  assert.equal(out.content, "Hello");
  assert.deepEqual(out.tool_calls, [{ id: "t1", name: "website_get_plan", arguments: { id: 1 } }]);
});

test("streaming client asks for a stream and falls back to plain JSON", async () => {
  const bodies = [];
  const streamFetch = async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, headers: new Headers({ "content-type": "text/event-stream" }), body: sse([{ choices: [{ delta: { content: "Hi" } }] }, "[DONE]"]) }; };
  const got = [];
  const llm = openAICompatible({ baseUrl: "https://r.example/v1", model: "m", apiKey: "k", fetchFn: streamFetch });
  assert.equal((await llm.chat({ messages: [], tools: [], onDelta: (p) => got.push(p) })).content, "Hi");
  assert.equal(bodies[0].stream, true);
  const plainFetch = async () => ({ ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ choices: [{ message: { content: "Plain" } }] }) });
  const got2 = [];
  const llm2 = openAICompatible({ baseUrl: "https://r.example/v1", model: "m", apiKey: "k", fetchFn: plainFetch });
  assert.equal((await llm2.chat({ messages: [], tools: [], onDelta: (p) => got2.push(p) })).content, "Plain");
  assert.deepEqual(got2, ["Plain"]);
  // no onDelta: no stream requested
  const b3 = [];
  await openAICompatible({ baseUrl: "https://r.example/v1", model: "m", apiKey: "k", fetchFn: async (u, i) => { b3.push(JSON.parse(i.body)); return plainFetch(); } }).chat({ messages: [], tools: [] });
  assert.equal(b3[0].stream, undefined);
});

const fixture = readJson("tests/fixtures/scholarships.fixture.json");
const fairNet = readJson("site/fairshot.network.json");
const fairManifest = readJson("site/agent-manifest.json");

test("only the front agent's own reply is streamed; a preamble before a tool call is cleared", async () => {
  const deltas = [];
  let resets = 0;
  const streamy = {
    describe: () => ({}),
    steps: [
      { content: "Let me check", tool_calls: [{ id: "a", name: "eligibility_checker", arguments: { request: "x" } }], stream: "Let me check" },
      { content: "", tool_calls: [{ id: "b", name: "website_check_eligibility", arguments: {} }] },
      { content: "inner secret words", tool_calls: [], stream: "inner secret words" },
      { content: "Final answer", tool_calls: [], stream: "Final answer" },
    ],
    i: 0,
    async chat({ onDelta }) { const s = this.steps[this.i++]; if (s.stream && onDelta) onDelta(s.stream); return s; },
  };
  const rt = createRuntime({ siteOrigin: "http://localhost:8090", manifest: fairManifest, actions: createSiteActions({ data: fixture, store: { plan: [] }, today: () => "2026-12-17" }), llm: streamy });
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "x", sly: {}, onDelta: (p) => deltas.push(p), onReset: () => resets++ });
  assert.equal(out.text, "Final answer");
  assert.deepEqual(deltas, ["Let me check", "Final answer"]);
  assert.equal(resets, 1);
  assert.ok(!deltas.join("").includes("inner secret"), "inner agent text is not streamed to the visitor");
});

test("demo mode streams word by word", async () => {
  const deltas = [];
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: createSiteActions({ data: fixture, store: { plan: [] }, today: () => "2026-12-17" }), llm: demoModel({ delayMs: 0 }) });
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "which scholarships?", sly: { grad_year: 2027 }, onDelta: (p) => deltas.push(p) });
  assert.ok(deltas.length > 5);
  assert.equal(deltas.join(""), out.text);
});

test("partner site: FairShot's write tools are hidden, and the reply never says 'add ... to my plan'", async () => {
  const COUNSELOR = "http://localhost:8091", FAIR = "http://localhost:8090";
  const files = { [FAIR + "/agent-manifest.json"]: fairManifest, [FAIR + "/fairshot.network.json"]: fairNet };
  const fairActions = createSiteActions({ data: fixture, store: { plan: [] }, today: () => "2026-12-17" });
  const traces = [];
  const seenTools = [];
  const demo = demoModel({ delayMs: 0 });
  const llm = { describe: demo.describe, chat: (a) => { seenTools.push(a.tools.map((t) => t.function.name)); return demo.chat(a); } };
  const rt = createRuntime({
    siteOrigin: COUNSELOR, manifest: readJson("peer/agent-manifest.json"), links: readJson("peer/links.json"),
    actions: createCounselorActions({ getStudent: () => ({ grade: 12 }) }), llm, consent: async () => true,
    fetchJson: async (u) => ({ json: structuredClone(files[u]), finalUrl: u }),
    bridgeCall: async (m) => fairActions[m.action].handler(m.args, { sly: m.sly }), onTrace: (e) => traces.push(e),
  });
  const out = await rt.run({ network: readJson("peer/counselor_desk.network.json"), frontMan: "counselor_assistant", request: "Find scholarships for this student", sly: { grad_year: 2027, gpa: 3.6, major: "engineering", citizenship: "US citizen", state: "NY", lunch: "free_reduced" }, networkName: "counselor_desk" });
  assert.equal(out.status, "ok", out.error);
  assert.match(out.text, /You look eligible/);
  assert.doesNotMatch(out.text, /to my plan/);
  assert.ok(seenTools.flat().every((n) => !/add_to_plan|remove_from_plan|export_calendar/.test(n)), "write tools never offered on the partner side");
  assert.ok(traces.some((t) => t.type === "tool_hidden" && t.tool === "website_add_to_plan"));
});

test("remove_from_plan asks first and then removes", async () => {
  const store = { plan: [{ id: "S-101", name: "A", deadline: "2027-02-01" }] };
  const asked = [];
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: createSiteActions({ data: fixture, store }), llm: scripted([toolCall("website_remove_from_plan", { id: "s-101" }), (m) => say(m.at(-1).content)]), confirm: async (c) => { asked.push(c.action); return true; } });
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "remove", sly: {} });
  assert.deepEqual(asked, ["remove_from_plan"]);
  assert.match(out.text, /"removed":"S-101"/);
  assert.equal(store.plan.length, 0);
});

test("static build: self-contained folders, public addresses wired, checker passes over a plain static host", async () => {
  const out = await mkdtemp(join(tmpdir(), "fairshot-dist-"));
  const a = staticServer(join(out, "fairshot")).listen(0);
  const b = staticServer(join(out, "counselor")).listen(0);
  after(() => { a.close(); b.close(); });
  await Promise.all([a, b].map((s) => new Promise((r) => s.once("listening", r))));
  const fair = `http://localhost:${a.address().port}/`, couns = `http://localhost:${b.address().port}/`;
  await build({ fairshot: fair, counselor: couns, out });
  const cm = JSON.parse(await readFile(join(out, "counselor/agent-manifest.json"), "utf8"));
  assert.deepEqual(cm.allowed_peers, [new URL(fair).origin]);
  assert.equal(JSON.parse(await readFile(join(out, "counselor/links.json"), "utf8")).networks.counselor_desk.fairshot, fair + "fairshot");
  const fm = JSON.parse(await readFile(join(out, "fairshot/agent-manifest.json"), "utf8"));
  assert.deepEqual(fm.actions.bridge_origins, [new URL(couns).origin]);
  await assert.rejects(readFile(join(out, "fairshot/data/scholarships.candidate.json")));
  for (const base of [fair, couns]) {
    const r = await checkSite(base);
    assert.ok(r.pass, JSON.stringify(r.results.filter((x) => x.ok !== true)));
    assert.ok(r.results.some((x) => x.check.includes("runtime file is served") && x.ok), "runtime copied into " + base);
  }
  await assert.rejects(build({ fairshot: "http://example.com/", counselor: couns, out }), /https/);
  await assert.rejects(build({ fairshot: "https://x.example/a/", counselor: "https://x.example/b/", out }), /two different origins/);
  const h = await readFile(join(out, "fairshot/_headers"), "utf8");
  const bridgeRule = h.split("\n\n").find((b) => b.startsWith("/bridge.html"));
  // a subpath host gets subpath rules
  const sub = await mkdtemp(join(tmpdir(), "fairshot-sub-"));
  await build({ fairshot: "https://a.example/fairshot/", counselor: "https://b.example/counselor/", out: sub });
  const hs = await readFile(join(sub, "fairshot/_headers"), "utf8");
  assert.match(hs, /^\/fairshot\/bridge\.html\n  Content-Security-Policy: frame-ancestors https:\/\/b\.example$/m);
  assert.match(hs, /^\/fairshot\/\*\.json$/m);
  assert.match(bridgeRule, new RegExp("frame-ancestors " + new URL(couns).origin));
  assert.ok(!h.split("\n\n").some((b) => b.startsWith("/*\n") && b.includes("frame-ancestors")), "no wildcard frame-ancestors that would also hit the bridge");
});

test("trace lines are plain English and show what left the page", async () => {
  const { describeTrace } = await import("../runtime/ui.js");
  assert.equal(describeTrace({ type: "peer_loaded", network: "fairshot", origin: "https://f.example", sly_fields_sent: ["gpa", "state"] }), 'Loaded network "fairshot" from https://f.example; private fields sent: gpa, state');
  assert.match(describeTrace({ type: "confirm_answer", action: "add_to_plan", approved: false }), /said no to add_to_plan/);
});

test("demo hint skips scholarships already in the plan and never shows the internal marker", async () => {
  const store = { plan: [{ id: "S-102", name: "x", deadline: "2027-01-20" }] };
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: createSiteActions({ data: fixture, store, today: () => "2026-12-17" }), llm: demoModel({ delayMs: 0 }) });
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "which scholarships?", sly: { state: "NY", grad_year: 2027, gpa: 3.6, lunch: "free_reduced", first_gen: true, citizenship: "US citizen", major: "engineering" } });
  assert.match(out.text, /add S-106 to my plan/);
  assert.doesNotMatch(out.text, /\[in plan/);
});

test("FairShot itself: the real profile values never appear in anything sent to the model provider", async () => {
  const bodies = [];
  const replies = [
    { tool_calls: [{ id: "a", type: "function", function: { name: "eligibility_checker", arguments: JSON.stringify({ request: "what can I get" }) } }] },
    { tool_calls: [{ id: "b", type: "function", function: { name: "website_check_eligibility", arguments: "{}" } }] },
    { content: "inner summary" },
    { content: "final" },
  ];
  const fetchFn = async (url, init) => { bodies.push(init.body); return { ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ choices: [{ message: replies[bodies.length - 1] }] }) }; };
  const llm = openAICompatible({ baseUrl: "https://router.example/v1", model: "m", apiKey: "k", fetchFn });
  const sly = { state: "WY", grad_year: 2027, gpa: 3.87, major: "engineering", citizenship: "permanent resident", lunch: "free_reduced", first_gen: true };
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: createSiteActions({ data: fixture, store: { plan: [] }, today: () => "2026-12-17" }), llm });
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "what can I get", sly });
  assert.equal(out.status, "ok", out.error);
  assert.equal(bodies.length, 4);
  const sent = bodies.join("\n");
  assert.match(sent, /S-102/, "results do reach the model");
  for (const v of ['"WY"', "3.87", "free_reduced", "permanent resident", "class of 2027", "fits engineering"]) assert.ok(!sent.includes(v), "leaked " + v);
});

test("gated or rule-less scholarships are 'check first', never confirmed matches; lunch 'no' means check, not ruled out", async () => {
  const { checkAll, checkOne } = await import("../site/js/eligibility.js");
  const list = [
    { id: "A-01", name: "Union", amount: "$1", deadline: "2027-02-01", tags: ["x"], criteria: { grad_years: [2027] }, gate: "Union families only." },
    { id: "A-02", name: "NoRules", amount: "$1", deadline: "2027-02-01", tags: ["x"], criteria: {} },
    { id: "A-03", name: "Plain", amount: "$1", deadline: "2027-02-01", tags: ["x"], criteria: { grad_years: [2027] } },
  ];
  const r = checkAll(list, { grad_year: 2027 }, "", "2026-12-17");
  assert.deepEqual(r.eligible.map((s) => s.id), ["A-03"]);
  assert.deepEqual(r.check_first.map((s) => s.id).sort(), ["A-01", "A-02"]);
  const need = checkOne({ criteria: { need_based: true } }, { lunch: "no" });
  assert.equal(need.status, "maybe");
  assert.match(need.missing[0], /income rules/);
});

test("local date, not UTC", async () => {
  const { localToday } = await import("../site/site-actions.js");
  assert.equal(localToday(new Date(2027, 0, 5, 23, 30)), "2027-01-05");
});

test("the on-page safety self-test passes every case against the real runtime", async () => {
  const { runSelfTests } = await import("../site/js/self-test.js");
  const results = await runSelfTests({ createRuntime, network: fairNet, manifest: fairManifest, data: readJson("site/data/scholarships.json") });
  assert.equal(results.length, 7);
  for (const r of results) assert.ok(r.ok, `${r.name}: ${r.detail}`);
});

test("demo mode: 'tell me about X' searches by name; write preflight refuses before asking", async () => {
  const asked = [];
  const store = { plan: [] };
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: createSiteActions({ data: readJson("site/data/scholarships.json"), store, today: () => "2026-12-17" }), llm: demoModel({ delayMs: 0 }), confirm: async (c) => { asked.push(c.action); return true; } });
  let out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "tell me about Dell", sly: {} });
  assert.match(out.text, /FS-03 Dell Scholars Program/);
  out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "make a calendar file", sly: {} });
  assert.match(out.text, /plan is empty/);
  assert.deepEqual(asked, [], "no confirm box for a write that cannot happen");
});

test("stop and time limit abort a hung model call with a visible reason", async () => {
  const hung = { describe: () => ({}), chat: ({ signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))) };
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: {}, llm: hung, limits: { maxElapsedMs: 60 } });
  let out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "x" });
  assert.deepEqual(out, { status: "error", error: "time limit reached" });
  const stop = new AbortController();
  const rt2 = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: {}, llm: hung });
  setTimeout(() => stop.abort(), 20);
  out = await rt2.run({ network: fairNet, frontMan: "fairshot_desk", request: "x", signal: stop.signal });
  assert.equal(out.error, "you stopped it");
});

test("bad JSON tool arguments are refused, not run as {}", async () => {
  const fetchFn = async () => ({ ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ choices: [{ message: { tool_calls: [{ id: "a", function: { name: "website_get_plan", arguments: "{\"trunc" } }] } }] }) });
  const llm = openAICompatible({ baseUrl: "https://r.example/v1", model: "m", apiKey: "k", fetchFn });
  const r = await llm.chat({ messages: [], tools: [] });
  assert.match(r.tool_calls[0].argumentsError, /not valid JSON/);
  const errFetch = async () => ({ ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ error: { message: "quota" } }) });
  await assert.rejects(openAICompatible({ baseUrl: "https://r.example/v1", model: "m", apiKey: "k", fetchFn: errFetch }).chat({ messages: [], tools: [] }), /quota/);
});

test("a second message while one is running is refused, not mixed in", async () => {
  let release;
  const slow = { describe: () => ({}), chat: () => new Promise((r) => { release = () => r({ content: "done", tool_calls: [] }); }) };
  const rt = createRuntime({ siteOrigin: "x", manifest: fairManifest, actions: {}, llm: slow });
  const first = rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "a" });
  await new Promise((r) => setTimeout(r, 5));
  const second = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "b" });
  assert.match(second.error, /Still working/);
  release();
  assert.equal((await first).text, "done");
});

test("the partner demo links both ways including on subpath hosts", async () => {
  const out = await mkdtemp(join(tmpdir(), "fairshot-links-"));
  const fairshot = "https://a.example/student/", counselor = "https://b.example/desk/";
  await build({ fairshot, counselor, out });
  for (const [dir, target] of [["fairshot", counselor], ["counselor", fairshot]]) {
    const html = await readFile(join(out, dir, "index.html"), "utf8");
    assert.ok(html.split("</header>")[0].includes(`href="${target}"`), dir + " missing partner link");
  }
});

test("both desks allow local and HTTPS providers but only Counselor Desk can frame FairShot", async () => {
  const { providerUrlAllowed } = await import("../runtime/llm.js");
  const out = await mkdtemp(join(tmpdir(), "fairshot-csp-"));
  await build({ fairshot: "https://a.example/", counselor: "https://b.example/", out });
  for (const [path, frame] of [
    [new URL("../site/index.html", import.meta.url), "'none'"],
    [new URL("../peer/index.html", import.meta.url), "http://localhost:8090"],
    [join(out, "fairshot/index.html"), "'none'"],
    [join(out, "counselor/index.html"), "https://a.example"],
  ]) {
    const html = await readFile(path, "utf8");
    assert.equal(html.match(/connect-src ([^;"]+)/)[1], "'self' https: http://localhost:* http://127.0.0.1:*");
    assert.equal(html.match(/frame-src ([^;"]+)/)[1], frame);
  }
  for (const u of ["https://example.com", "http://127.0.0.1:11434", "http://localhost:11434"]) assert.ok(providerUrlAllowed(new URL(u)));
  for (const u of ["http://[::1]:11434", "ftp://localhost", "http://localhost.example.org"]) assert.equal(providerUrlAllowed(new URL(u)), false);
});
