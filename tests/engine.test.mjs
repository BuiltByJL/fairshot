import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime, peerToolName } from "../runtime/engine.js";
import { demoModel } from "../runtime/demo-model.js";
import { openAICompatible } from "../runtime/llm.js";
import { createSiteActions } from "../site/site-actions.js";
import { createCounselorActions } from "../peer/site-actions.js";
import { readJson, scripted, toolCall, say } from "./helpers.mjs";

const FAIR = "http://localhost:8090";
const COUNSELOR = "http://localhost:8091";
const fairNet = readJson("site/fairshot.network.json");
const fairManifest = readJson("site/agent-manifest.json");
const data = readJson("tests/fixtures/scholarships.fixture.json");
const counselorNet = readJson("peer/counselor_desk.network.json");
const counselorManifest = readJson("peer/agent-manifest.json");
const profile = { state: "NY", grad_year: 2027, gpa: 3.6, lunch: "free_reduced", first_gen: true, citizenship: "US citizen", major: "engineering" };

function fairRuntime(llm, extra = {}) {
  const store = { plan: [] };
  const downloads = [];
  const actions = createSiteActions({ data, store, download: (f, t) => downloads.push([f, t]), today: () => "2026-12-17" });
  const traces = [];
  const rt = createRuntime({ siteOrigin: FAIR, manifest: fairManifest, actions, llm, onTrace: (e) => traces.push(e), ...extra });
  return { rt, store, downloads, traces, run: (request) => rt.run({ network: fairNet, frontMan: "fairshot_desk", request, sly: profile, networkName: "fairshot" }) };
}

test("front agent delegates to internal agent, which calls a grounded site action", async () => {
  const llm = scripted([
    toolCall("eligibility_checker", { request: "what can I get?" }),
    toolCall("website_check_eligibility", { keywords: "" }),
    (m) => say("inner:" + m.at(-1).content),
    (m) => say("front got " + JSON.parse(m.at(-1).content).result.answer.length + " chars"),
  ]);
  const { run, traces } = fairRuntime(llm);
  const out = await run("what can I get?");
  assert.equal(out.status, "ok");
  assert.match(out.text, /front got \d+ chars/);
  const toolResult = llm.seen[2].messages.at(-1).content;
  assert.match(toolResult, /S-102/);
  assert.ok(!toolResult.includes("free_reduced"), "raw private values are not echoed back");
  assert.ok(traces.some((t) => t.type === "agent_start" && t.agent === "eligibility_checker"));
});

test("writes need the visitor's confirmation; a no means nothing happens", async () => {
  const llm = scripted([toolCall("website_add_to_plan", { id: "S-101" }), (m) => say(m.at(-1).content)]);
  const asked = [];
  const { run, store } = fairRuntime(llm, { confirm: async (c) => { asked.push(c); return false; } });
  const out = await run("add S-101");
  assert.equal(asked[0].action, "add_to_plan");
  assert.equal(asked[0].origin, FAIR);
  assert.deepEqual(asked[0].args, { id: "S-101" });
  assert.match(out.text, /cancelled/);
  assert.equal(store.plan.length, 0);
});

test("bad arguments are refused before the handler runs", async () => {
  const llm = scripted([toolCall("website_add_to_plan", { id: "S-101", extra: 1 }), (m) => say(m.at(-1).content)]);
  const { run, store } = fairRuntime(llm, { confirm: async () => true });
  const out = await run("add");
  assert.match(out.text, /invalid arguments/);
  assert.equal(store.plan.length, 0);
});

test("a write that times out is reported unknown and never retried", async () => {
  let calls = 0;
  const actions = { add_to_plan: { description: "x", effect: "write", parameters: { type: "object" }, timeoutMs: 20, handler: () => { calls++; return new Promise(() => {}); } } };
  const llm = scripted([toolCall("website_add_to_plan", {}), (m) => say(m.at(-1).content)]);
  const rt = createRuntime({ siteOrigin: FAIR, manifest: fairManifest, actions, llm, confirm: async () => true });
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "x", sly: {} });
  assert.match(out.text, /"status":"unknown"/);
  assert.equal(calls, 1);
});

test("invalid network is stopped before any model call, with a visible error", async () => {
  const llm = scripted([]);
  const bad = structuredClone(fairNet); bad.tools[0].tools.push("ghost");
  const rt = createRuntime({ siteOrigin: FAIR, llm });
  const out = await rt.run({ network: bad, frontMan: "fairshot_desk", request: "x" });
  assert.equal(out.status, "error");
  assert.match(out.error, /rejected before running/);
  assert.equal(llm.seen.length, 0);
});

test("over-budget requests stop with a visible error", async () => {
  const loop = () => toolCall("eligibility_checker", { request: "again" });
  const llm = scripted(Array(100).fill(loop));
  const { rt } = fairRuntime(llm);
  rt.limits.maxInvocations = 5;
  const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "x", sly: {} });
  assert.equal(out.status, "error");
  assert.match(out.error, /limit/);
});

// ---- partner site (peer) loading ----
function fakeWeb(log) {
  const files = {
    [FAIR + "/agent-manifest.json"]: fairManifest,
    [FAIR + "/fairshot.network.json"]: fairNet,
    [COUNSELOR + "/agent-manifest.json"]: counselorManifest,
    [COUNSELOR + "/counselor_desk.network.json"]: counselorNet,
  };
  return async (url) => {
    log.push({ url });
    if (!files[url]) throw new Error("404 " + url);
    return { json: structuredClone(files[url]), finalUrl: url };
  };
}

function counselorRuntime(llm, over = {}) {
  const log = [];
  const bridged = [];
  const fairActions = createSiteActions({ data, store: { plan: [] }, today: () => "2026-12-17" });
  const bridgeCall = async (msg) => { bridged.push(structuredClone(msg)); return fairActions[msg.action].handler(msg.args, { sly: msg.sly }); };
  const traces = [];
  const rt = createRuntime({
    siteOrigin: COUNSELOR, manifest: counselorManifest, links: readJson("peer/links.json"),
    actions: createCounselorActions({ getStudent: () => ({ grade: 12, interests: ["engineering"] }) }),
    llm, consent: async () => true, fetchJson: fakeWeb(log), bridgeCall, onTrace: (e) => traces.push(e), ...over,
  });
  const sly = { ...profile, lunch: "free_reduced", household_income: "SECRET-INCOME-123" };
  return { rt, log, bridged, traces, run: (request = "Find scholarships for this student") => rt.run({ network: counselorNet, frontMan: "counselor_assistant", request, sly, networkName: "counselor_desk" }) };
}

test("loads the exact named partner network after consent and runs it locally", async () => {
  const peerName = peerToolName(FAIR + "/fairshot");
  const consentSeen = [];
  const llm = scripted([
    toolCall(peerName, { request: "Scholarships for a class of 2027 engineering student" }),
    toolCall("eligibility_checker", { request: "check" }),
    toolCall("website_check_eligibility", {}),
    (m) => say("inner " + m.at(-1).content),
    (m) => say("fairshot: " + m.at(-1).content),
    (m) => say("counselor relays: " + m.at(-1).content),
  ]);
  const { run, log, bridged } = counselorRuntime(llm, { consent: async (c) => { consentSeen.push(c); return true; } });
  const out = await run();
  assert.equal(out.status, "ok", out.error);
  assert.equal(consentSeen[0].origin, FAIR);
  assert.deepEqual(log.map((l) => l.url), [FAIR + "/agent-manifest.json", FAIR + "/fairshot.network.json"]);
  // Private context: only the allowed fields reached the partner's action.
  assert.deepEqual(Object.keys(bridged[0].sly).sort(), ["citizenship", "gpa", "grad_year", "major", "state"]);
  assert.match(out.text, /S-102/); // STEM award confirmed from shared fields
  assert.match(out.text, /free or reduced lunch status/); // need-based ones are "maybe": lunch was not shared
});

test("the partner never receives the user's key, income, or router", async () => {
  const sent = [];
  const fetchFn = async (url, init) => {
    sent.push({ url, init });
    const n = sent.length;
    const msg = n === 1 ? { tool_calls: [{ id: "a", function: { name: peerToolName(FAIR + "/fairshot"), arguments: JSON.stringify({ request: "scholarships for 2027" }) } }] } : { content: "ok " + n };
    return { ok: true, json: async () => ({ choices: [{ message: msg }] }) };
  };
  const llm = openAICompatible({ baseUrl: "https://router.example/v1", model: "m", apiKey: "sk-USER-KEY-999", fetchFn });
  const { run, log, bridged } = counselorRuntime(llm);
  const out = await run();
  assert.equal(out.status, "ok", out.error);
  const toPartner = JSON.stringify([log, bridged]);
  assert.ok(!toPartner.includes("sk-USER-KEY-999"));
  assert.ok(!toPartner.includes("SECRET-INCOME-123"));
  assert.ok(sent.every((s) => s.url.startsWith("https://router.example/v1")), "all model calls go to the caller's router");
  assert.ok(sent.every((s) => !s.init.body.includes("sk-USER-KEY-999")), "key is only in the auth header, never in prompts");
  assert.ok(!JSON.stringify(sent.map((s) => s.init.body)).includes("SECRET-INCOME-123"), "private context never goes into prompts");
});

test("declined consent, denied origin, wrong name and cycles all fail closed with visible errors", async () => {
  const peerName = peerToolName(FAIR + "/fairshot");
  const relay = (m) => say(m.at(-1).content);
  // declined
  let r = counselorRuntime(scripted([toolCall(peerName, { request: "x" }), relay]), { consent: async () => false });
  let out = await r.run();
  assert.match(out.text, /declined/); assert.equal(r.log.length, 0);
  // denied by peer policy
  r = counselorRuntime(scripted([toolCall(peerName, { request: "x" }), relay]), { manifest: { ...counselorManifest, allowed_peers: [] } });
  out = await r.run();
  assert.match(out.text, /not allowed/); assert.equal(r.log.length, 0);
  // exact name only
  const wrongNet = structuredClone(counselorNet); wrongNet.tools[0].tools = ["website_get_student_context", FAIR + "/fair"];
  r = counselorRuntime(scripted([toolCall(peerToolName(FAIR + "/fair"), { request: "x" }), relay]));
  out = await r.rt.run({ network: wrongNet, frontMan: "counselor_assistant", request: "x", sly: {}, networkName: "counselor_desk" });
  assert.match(out.text, /no network named exactly "fair"/);
  // cycle: FairShot -> Counselor -> FairShot
  const cyc = structuredClone(fairNet); cyc.tools[0].tools.push(COUNSELOR + "/counselor_desk");
  const cycCounselor = structuredClone(counselorNet); cycCounselor.tools[0].tools = [FAIR + "/fairshot"];
  const log = [];
  const files = { [COUNSELOR + "/agent-manifest.json"]: counselorManifest, [COUNSELOR + "/counselor_desk.network.json"]: cycCounselor, [FAIR + "/agent-manifest.json"]: fairManifest, [FAIR + "/fairshot.network.json"]: cyc };
  const llm = scripted([toolCall("peer_counselor_desk", { request: "x" }), toolCall("peer_fairshot", { request: "x" }), toolCall("peer_counselor_desk", { request: "x" }), relay, relay, relay]);
  const rt = createRuntime({ siteOrigin: FAIR, manifest: { ...fairManifest, allowed_peers: [COUNSELOR, FAIR] }, llm, consent: async () => true, fetchJson: async (u) => { log.push(u); return { json: structuredClone(files[u]), finalUrl: u }; } });
  out = await rt.run({ network: cyc, frontMan: "fairshot_desk", request: "x", sly: {}, networkName: "fairshot" });
  assert.match(JSON.stringify(llm.seen.at(-1).messages), /composition cycle/);
});

test("demo mode works end to end with no key: check, add with confirm, calendar", async () => {
  const confirmed = [];
  const { rt, store, downloads } = fairRuntime(demoModel({ delayMs: 0 }), { confirm: async (c) => { confirmed.push(c.action); return true; } });
  const go = (request) => rt.run({ network: fairNet, frontMan: "fairshot_desk", request, sly: profile, networkName: "fairshot" });
  let out = await go("Which scholarships can I get?");
  assert.match(out.text, /You look eligible for 4/);
  assert.match(out.text, /add S-102 to my plan/, "the hint names a real eligible code");
  out = await go("add S-101 to my plan");
  assert.match(out.text, /Added Sample Lighthouse First-Gen Award/);
  out = await go("make a calendar file");
  assert.match(out.text, /fairshot-plan.ics/);
  assert.deepEqual(confirmed, ["add_to_plan", "export_calendar"]);
  assert.equal(store.plan.length, 1);
  assert.equal(downloads.length, 1);
});

test("BYOK client refuses to call without a key, with a clear setup error", async () => {
  const llm = openAICompatible({ baseUrl: "https://x/v1", model: "m", apiKey: "", fetchFn: async () => { throw new Error("should not call"); } });
  await assert.rejects(llm.chat({ messages: [], tools: [] }), /Setup needed/);
});

for (const [reason, limits] of [
  ["step limit", { maxSteps: 2 }],
  ["agent call limit", { maxInvocations: 1 }],
  ["composition depth limit", { maxDepth: 0 }],
  ["you stopped it", {}],
  ["time limit", { maxElapsedMs: 20 }],
]) {
  test(`nested ${reason} ends the run before another tool or reply`, async () => {
    const controller = new AbortController();
    const batch = { tool_calls: [
      ...toolCall("eligibility_checker", { request: "check" }).tool_calls,
      ...toolCall("website_check_eligibility").tool_calls,
    ] };
    const llm = scripted([batch, async () => {
      if (reason === "you stopped it") controller.abort();
      if (reason === "time limit") await new Promise(resolve => setTimeout(resolve, 40));
      return toolCall("website_check_eligibility");
    }, toolCall("website_check_eligibility"), say("continued")]);
    const { rt, traces } = fairRuntime(llm, { limits });
    const out = await rt.run({ network: fairNet, frontMan: "fairshot_desk", request: "check", signal: controller.signal });
    assert.equal(out.status, "error");
    assert.match(out.error, new RegExp(reason));
    assert.equal(traces.filter(t => t.type === "tool_call" && t.agent === "fairshot_desk").length, 1);
    assert.equal(llm.seen.filter(t => t.agent === "fairshot_desk").length, 1);
  });
}

test("partner limits stop the caller but an offline partner is recoverable", async () => {
  const peer = toolCall(peerToolName(FAIR + "/fairshot"), { request: "check" });
  const relay = m => say(m.at(-1).content);
  const offline = counselorRuntime(scripted([peer, relay]), { fetchJson: async () => { throw new Error("offline"); } });
  assert.match((await offline.run()).text, /offline/);
  for (const limits of [{ maxInvocations: 1 }, { maxRemoteCalls: 0 }]) {
    const result = await counselorRuntime(scripted([peer, relay]), { limits }).run();
    assert.equal(result.status, "error");
    assert.match(result.error, /limit|too many partner/);
  }
});

test("Stop during a long demo reply prevents further streamed words", async () => {
  const controller = new AbortController();
  let pieces = 0;
  const model = demoModel({ delayMs: 0 });
  await assert.rejects(model.chat({
    messages: [{ role: "user", content: "help" }], tools: [], signal: controller.signal,
    onDelta: () => { pieces++; controller.abort(); },
  }), { name: "AbortError" });
  assert.equal(pieces, 1);
});
