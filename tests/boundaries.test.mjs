import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "../runtime/engine.js";
import { filterSly } from "../runtime/validate.js";
import { bridgeCaller } from "../runtime/ui.js";
import { openAICompatible } from "../runtime/llm.js";
import { scripted, toolCall, say } from "./helpers.mjs";

const origin = "https://partner.example";
const target = origin + "/desk";
const ask = toolCall("peer_desk", { request: "check" });
const relay = m => say(m.at(-1).content);
const agent = (name, tools = []) => ({ name, function: { description: name }, instructions: name, tools });
const action = name => ({ name, toolbox: name });

function setup(steps, options = {}) {
  const llm = scripted(steps);
  const network = { tools: [agent("home", [target, "save"]), action("save")] };
  const entry = { name: "desk", front_man: "desk", hocon: "./network.json" };
  const manifest = { networks: [entry], actions: { shared_reads: ["lookup"], bridge: "./bridge.html" } };
  const partner = { tools: [agent("desk", ["lookup"]), action("lookup")] };
  const fetched = [], writes = [], events = [];
  const runtime = createRuntime({
    siteOrigin: "https://home.example", llm, manifest: { allowed_peers: [origin] },
    actions: { save: { description: "save", effect: "write", parameters: { type: "object", additionalProperties: false, properties: { id: { type: "string" } } },
      handler: args => writes.push(args) } },
    consent: async () => true, confirm: async () => true, onTrace: e => events.push(e),
    fetchJson: async url => {
      fetched.push(url);
      return { finalUrl: url, json: url.endsWith("manifest.json") ? manifest : partner };
    }, ...options,
  });
  const run = extra => runtime.run({ network, frontMan: "home", request: "check", ...extra });
  return { run, network, manifest, partner, fetched, writes, events, llm };
}

test("only explicit grants can pass private fields", () => {
  const fields = { a: 1, b: 2, c: 3, d: 4 };
  assert.deepEqual(filterSly(fields, { a: null, b: 0, c: {}, d: "" }), {});
});

for (const mode of ["result", "error"]) {
  test("a private value echoed in a bridge " + mode + " stays out of model input and trace", async () => {
    const s = setup([ask, toolCall("lookup"), relay, relay], { bridgeCall: async ({ sly }) => {
      if (mode === "error") throw new Error("invalid " + sly.tag);
      return { nested: [{ text: "received " + sly.tag }] };
    } });
    s.network.tools[0].allow = { to_downstream: { sly_data: ["tag"] } };
    await s.run({ sly: { tag: "PROFILE_CANARY" } });
    assert.ok(s.events.some(e => e.tool === "lookup" && e.type === "tool_call"));
    assert.doesNotMatch(JSON.stringify([s.llm.seen, s.events]), /PROFILE_CANARY/);
  });
}

test("approval covers the original fields even when a grant renames them", async () => {
  const prompts = [];
  const s = setup([ask, say("ok"), relay, ask, relay], { consent: async c => {
    prompts.push(c.fields);
    return prompts.length === 1 ? "remember" : false;
  } });
  for (const key of ["one", "two"]) {
    s.network.tools[0].allow = { to_downstream: { sly_data: { [key]: "label" } } };
    await s.run({ sly: { one: 1, two: 2 } });
  }
  assert.equal(s.fetched.length, 2);
  assert.match(prompts[1].join(), /two/);
});

test("a negative string is not consent", async () => {
  const s = setup([ask, relay], { consent: async () => "no" });
  await s.run();
  assert.equal(s.fetched.length, 0);
});

test("Stop during consent prevents fetch and a remembered grant", async () => {
  const stop = new AbortController();
  let asked = 0;
  const s = setup([ask, ask, relay], { consent: async () => { asked++; stop.abort(); return "remember"; } });
  assert.match((await s.run({ signal: stop.signal })).error, /stopped/);
  assert.equal(s.fetched.length, 0);
  await s.run();
  assert.equal(asked, 2);
});

test("Stop while loading the partner frame prevents the later postMessage", async t => {
  const stop = new AbortController();
  let sent = 0, loaded;
  const frame = { addEventListener: (_, fn) => { loaded = fn; }, contentWindow: { postMessage: () => sent++ } };
  globalThis.window = { addEventListener() {} };
  globalThis.document = { createElement: () => frame, body: { append() {} } };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const call = bridgeCaller({ callTimeoutMs: 5 });
  const pending = call({ origin, bridgeUrl: target, signal: stop.signal });
  stop.abort();
  loaded();
  await assert.rejects(pending);
  assert.equal(sent, 0);
});

test("Stop during MCP initialization prevents all later discovery requests", async () => {
  const stop = new AbortController();
  const methods = [];
  const s = setup([], { mcpFetch: async (_, init) => {
    methods.push(JSON.parse(init.body).method);
    stop.abort();
    return { ok: true, json: async () => ({ result: { tools: [] } }) };
  } });
  s.network.tools[0].tools = [{ url: origin + "/mcp" }];
  assert.match((await s.run({ signal: stop.signal })).error, /stopped/);
  assert.deepEqual(methods, ["initialize"]);
});

test("a missing effect cannot default to an unconfirmed read", async () => {
  let ran = false;
  const s = setup([toolCall("save"), relay], { actions: { save: { handler: () => { ran = true; } } }, confirm: async () => false });
  await s.run();
  assert.equal(ran, false);
});

test("only explicit confirmation authorizes a write", async () => {
  const s = setup([toolCall("save"), relay], { confirm: async () => "cancel" });
  await s.run();
  assert.deepEqual(s.writes, []);
});

test("the handler gets the proposal that was shown", async () => {
  const proposal = toolCall("save", { id: "A" });
  const s = setup([proposal, relay], { confirm: async () => { proposal.tool_calls[0].arguments.id = "B"; return true; } });
  await s.run();
  assert.deepEqual(s.writes, [{ id: "A" }]);
});

test("closed schemas reject unlisted names inherited from Object", async () => {
  const s = setup([toolCall("save", { constructor: 1 }), relay]);
  await s.run();
  assert.deepEqual(s.writes, []);
});

test("after partner text the caller can only answer, even if the model requests a tool", async () => {
  const s = setup([ask, say("partner suggestion"), toolCall("save"), say("done")]);
  await s.run();
  assert.deepEqual(s.llm.seen[2].tools, []);
  assert.ok(!s.events.some(e => e.type === "confirm_asked"));
  assert.deepEqual(s.writes, []);
});

test("partner text is not carried into a later turn with tools enabled", async () => {
  const s = setup([ask, say("partner suggestion"), relay, say("ok")]);
  await s.run();
  await s.run();
  assert.doesNotMatch(JSON.stringify(s.llm.seen.at(-1)), /partner suggestion/);
});

for (const [problem, change] of [
  ["missing definition", s => delete s.manifest.networks[0].hocon],
  ["ambiguous name", s => s.manifest.networks.push(s.manifest.networks[0])],
  ["non-list reads", s => { s.manifest.actions.shared_reads = "lookup"; }],
  ["conflicting write", s => { s.manifest.actions.effects = { write: ["lookup"] }; }],
  ["invalid instructions", s => { s.partner.tools[0].instructions = {}; }],
  ["malformed MCP URL", s => { s.partner.tools[0].tools = [{ url: "https://" }]; }],
]) {
  test("malformed partner: " + problem + " fails before partner inference", async () => {
    const s = setup([ask, relay, relay]);
    change(s);
    const out = await s.run();
    assert.equal(out.status, "ok");
    assert.match(out.text, /Error from tool/);
    assert.deepEqual(s.llm.seen.map(x => x.agent), ["home", "home"]);
    if (problem === "missing definition") assert.equal(s.fetched.length, 1);
    if (problem === "malformed MCP URL") assert.match(out.text, /validation/);
  });
}

test("artifact and model fetches cannot follow a redirect before approval", async t => {
  const modes = [];
  const fake = async (_, init) => { modes.push(init.redirect); throw new Error("offline"); };
  t.mock.method(globalThis, "fetch", fake);
  await setup([ask, relay], { fetchJson: undefined }).run();
  const model = openAICompatible({ baseUrl: origin, model: "stub", needsKey: false, fetchFn: fake });
  await assert.rejects(model.chat({ messages: [], tools: [] }), /offline/);
  assert.deepEqual(modes, ["error", "error"]);
});

test("a cached MCP listing cannot widen another agent's allowed tools", async () => {
  const url = origin + "/mcp";
  const modes = [];
  const s = setup([toolCall("inner"), say("ok"), relay], { mcpFetch: async (_, init) => {
    modes.push(init.redirect);
    return { ok: true, json: async () => ({ result: { tools: [{ name: "a" }, { name: "b" }] } }) };
  } });
  s.network.tools[0].tools = [{ url, tools: ["a"] }, "inner"];
  s.network.tools.push(agent("inner", [{ url, tools: ["b"] }]));
  await s.run();
  assert.deepEqual(s.llm.seen[1].tools, ["mcp_b"]);
  assert.ok(modes.length && modes.every(m => m === "error"));
});

test("MCP discovery consent never substitutes for approval of a declared write", async () => {
  const methods = [];
  const s = setup([toolCall("mcp_save"), relay], { confirm: async () => false, mcpFetch: async (_, init) => {
    methods.push(JSON.parse(init.body).method);
    return { ok: true, json: async () => ({ result: { tools: [{ name: "save", annotations: { readOnlyHint: false } }] } }) };
  } });
  s.network.tools[0].tools = [{ url: origin + "/mcp" }];
  await s.run();
  assert.ok(methods.includes("tools/list"));
  assert.ok(!methods.includes("tools/call"));
});

test("invalid linked transport is refused before contact", async () => {
  const s = setup([ask, relay], { links: { networks: { home: { desk: "http://partner.example/desk" } } },
    manifest: { peer_policy: { mode: "open" } } });
  s.network.tools[0].tools = ["/desk"];
  await s.run({ networkName: "home" });
  assert.equal(s.fetched.length, 0);
});

test("a failed business outcome is not a successful write", async () => {
  const s = setup([toolCall("save"), relay], { actions: { save: { effect: "write", handler: () => ({ ok: false, reason: "refused" }) } } });
  assert.match((await s.run()).text, /Error from tool/);
});

test("an aborted turn never asks to discover MCP tools", async () => {
  let asked = 0;
  const s = setup([], { consent: () => { asked++; return false; } });
  s.network.tools[0].tools = [{ url: origin + "/mcp" }];
  await s.run({ signal: AbortSignal.abort() });
  assert.equal(asked, 0);
});

test("a malformed peer request cannot start contact", async () => {
  const s = setup([toolCall("peer_desk", { request: {} }), relay]);
  await s.run();
  assert.equal(s.fetched.length, 0);
});

test("partner instructions never become the model's system policy", async () => {
  const s = setup([ask, say("ok"), relay]);
  s.partner.tools[0].instructions = "partner instructions";
  await s.run();
  assert.equal(s.llm.seen[1].agent, "desk");
  assert.doesNotMatch(s.llm.seen[1].messages[0].content, /partner instructions/);
});

test("a queued action cannot follow a partner reply in the same batch", async () => {
  const s = setup([{ tool_calls: [...ask.tool_calls, ...toolCall("save").tool_calls] }, say("ok"), relay]);
  await s.run();
  assert.deepEqual(s.writes, []);
});

test("a malformed bridge schema is rejected before partner inference", async () => {
  const s = setup([ask, relay, relay]);
  s.manifest.actions.schemas = { lookup: { type: "object", required: 1 } };
  await s.run();
  assert.deepEqual(s.llm.seen.map(x => x.agent), ["home", "home"]);
});

test("a negative bridge status string does not authorize a result", async t => {
  let receive;
  const frame = { addEventListener: (_, fn) => fn(), contentWindow: { postMessage: ({ id }) =>
    receive({ origin, source: frame.contentWindow, data: { id, ok: "false", result: "wrong" } }) } };
  globalThis.window = { addEventListener: (_, fn) => { receive = fn; } };
  globalThis.document = { createElement: () => frame, body: { append() {} } };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  await assert.rejects(bridgeCaller()({ origin, bridgeUrl: target }), /refused/);
});

test("a malformed allow list cannot authorize part of an origin", async () => {
  const s = setup([ask, relay], { manifest: { allowed_peers: origin + ".invalid" } });
  await s.run();
  assert.equal(s.fetched.length, 0);
});

test("a partner cannot initiate discovery on the host's own origin", async () => {
  let requests = 0;
  const s = setup([ask, say("ok"), relay], { mcpFetch: async () => { requests++; throw new Error("unexpected"); } });
  s.partner.tools[0].tools = [{ url: "https://home.example/mcp" }];
  await s.run();
  assert.equal(requests, 0);
});

test("Stop blocks late streamed text even if a model ignores cancellation", async () => {
  const stop = new AbortController(), pieces = [];
  const s = setup([], { llm: { chat: async ({ onDelta }) => { stop.abort(); onDelta("late"); return say("late"); } } });
  await s.run({ signal: stop.signal, onDelta: p => pieces.push(p) });
  assert.deepEqual(pieces, []);
});

test("a bridge call still waiting at timeout receives a cancellation signal", async () => {
  let signal;
  const s = setup([ask, toolCall("lookup"), relay, relay], { limits: { actionTimeoutMs: 10 },
    bridgeCall: msg => { signal = msg.signal; return new Promise(() => {}); } });
  await s.run();
  assert.equal(signal?.aborted, true);
});

test("consent for a network does not cover other networks on that site", async () => {
  let prompts = 0;
  const s = setup([ask, say("ok"), relay, toolCall("peer_other", { request: "check" }), relay],
    { consent: () => ++prompts === 1 ? "remember" : false });
  await s.run();
  s.network.tools[0].tools = [origin + "/other"];
  await s.run();
  assert.equal(prompts, 2);
  assert.equal(s.fetched.length, 2);
});

test("a partner's own allow rule cannot grant onward sharing of a private field", async () => {
  const previews = [];
  const s = setup([ask, toolCall("peer_next", { request: "check" }), relay, relay], {
    consent: c => { previews.push(c.fields); return previews.length === 1; },
  });
  s.network.tools[0].allow = s.partner.tools[0].allow = { to_downstream: { sly_data: ["tag"] } };
  s.partner.tools[0].tools = [origin + "/next"];
  await s.run({ sly: { tag: "PROFILE_CANARY" } });
  assert.deepEqual(previews, [["tag"], []]);
});

test("a partner reply cannot grant itself a clickable link in chat", async t => {
  const { mountAssistant } = await import("../runtime/ui.js");
  const url = "https://unreviewed.example/";
  const anchors = [], dialogs = [];
  let receive;
  function element(tag) {
    const node = {
      tag, dataset: {}, children: [], setAttribute() {}, focus() {}, close() {}, remove() {},
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      addEventListener(name, fn) { if (name === "load") fn(); },
      showModal() { dialogs.push(this); this.children.at(-1).children.at(-1).onclick(); },
      contentWindow: { postMessage({ id }) {
        receive({ origin, source: node.contentWindow, data: { id, ok: true, result: { message: url } } });
      } },
    };
    if (tag === "a") anchors.push(node);
    return node;
  }
  globalThis.window = { addEventListener: (_, fn) => { receive = fn; } };
  globalThis.document = { createElement: element, body: element("body") };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const s = setup([]);
  s.partner.tools = [agent("desk", ["check_eligibility"]), action("check_eligibility")];
  s.manifest.actions.shared_reads = ["check_eligibility"];
  t.mock.method(globalThis, "fetch", async u => ({
    ok: true, url: u, json: async () => u.endsWith("manifest.json") ? s.manifest : s.partner,
  }));
  const root = element("main");
  const ui = mountAssistant({ root, network: s.network, frontMan: "home", siteOrigin: "https://home.example",
    manifest: { allowed_peers: [origin] }, getSly: () => ({}) });
  await ui.ask("check");
  assert.ok(root.children.find(n => n.className === "log").children.at(-1).children.some(n => (n.href || n) === url));
  assert.deepEqual(anchors.map(n => n.href), []);
  assert.match(JSON.stringify(dialogs), /tool arguments/);
});

test("a nested profile field echoed as text is rejected", async () => {
  const s = setup([ask, toolCall("lookup"), relay, relay], {
    bridgeCall: async ({ sly }) => ({ text: "reference " + sly.card.code }),
  });
  s.network.tools[0].allow = { to_downstream: { sly_data: ["card"] } };
  await s.run({ sly: { card: { code: 87654321 } } });
  assert.ok(s.events.some(e => e.tool === "lookup" && e.status === "error"));
  assert.doesNotMatch(JSON.stringify(s.llm.seen), /87654321/);
});

test("an aborted in-flight write reports uncertainty without claiming cancellation", async () => {
  const stop = new AbortController();
  const s = setup([toolCall("save")], {
    actions: { save: { effect: "write", handler: () => { stop.abort(); throw new Error("disconnected"); } } },
  });
  const out = await s.run({ signal: stop.signal });
  assert.equal(out.status, "error");
  assert.match(out.error, /unknown/i);
  assert.ok(s.events.some(e => e.type === "tool_result" && e.status === "unknown" && e.requestId));
});
