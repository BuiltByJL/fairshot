import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "../runtime/engine.js";
import { validateNetwork } from "../runtime/validate.js";
import { scripted, toolCall, say } from "./helpers.mjs";

const MCP = "https://tools.example/mcp";
// A fake MCP server (Streamable HTTP): JSON for initialize, an event stream for the rest.
function fakeMcp(log) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    log.push({ url, body, headers: init.headers, credentials: init.credentials });
    const headers = new Headers({ "content-type": body.method === "initialize" ? "application/json" : "text/event-stream", "mcp-session-id": "sess-1" });
    if (!("id" in body)) return { ok: true, status: 202, headers };
    let result;
    if (body.method === "initialize") result = { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "fake" } };
    if (body.method === "tools/list") result = { tools: [
      { name: "fafsa_dates", description: "FAFSA dates", inputSchema: { type: "object", properties: { year: { type: "integer" } }, required: ["year"], additionalProperties: false } },
      { name: "secret_admin", description: "should be filtered out", inputSchema: { type: "object" } },
    ] };
    if (body.method === "tools/call") result = body.params.name === "fafsa_dates" ? { content: [{ type: "text", text: `FAFSA ${body.params.arguments.year} opens Oct 1` }] } : { isError: true, content: [{ type: "text", text: "nope" }] };
    if (body.method === "initialize") return { ok: true, headers, json: async () => ({ jsonrpc: "2.0", id: body.id, result }) };
    const text = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result })}\n\n`;
    return { ok: true, headers, body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } }) };
  };
}

const net = { tools: [{ name: "front", function: { description: "d" }, instructions: "i", tools: [{ url: MCP, tools: ["fafsa_dates"] }] }] };

test("MCP descriptors validate; bad ones are refused", () => {
  assert.equal(validateNetwork(net, "front").ok, true);
  const bad = structuredClone(net); bad.tools[0].tools = [{ url: "http://evil.example/mcp" }];
  assert.match(validateNetwork(bad, "front").errors.join(), /https/);
});

test("MCP: consent first, only allowed tools offered, result reaches the model, no private context sent", async () => {
  const log = [];
  const asked = [];
  const llm = scripted([(m, tools) => { assert.deepEqual(tools.map((t) => t.function.name), ["mcp_fafsa_dates"]); return toolCall("mcp_fafsa_dates", { year: 2027 }); }, (m) => say(m.at(-1).content)]);
  const rt = createRuntime({ siteOrigin: "https://site.example", manifest: { allowed_peers: ["https://tools.example"] }, llm, mcpFetch: fakeMcp(log), consent: async (c) => { asked.push(c.origin); return true; } });
  const out = await rt.run({ network: net, frontMan: "front", request: "when does FAFSA open", sly: { gpa: 3.9, lunch: "free_reduced" } });
  assert.equal(out.status, "ok", out.error);
  assert.deepEqual(asked, ["https://tools.example"]);
  assert.match(out.text, /FAFSA 2027 opens Oct 1/);
  assert.deepEqual(log.map((l) => l.body.method), ["initialize", "notifications/initialized", "tools/list", "tools/call"]);
  assert.equal(log[3].headers["Mcp-Session-Id"], "sess-1");
  assert.ok(log.every((l) => l.credentials === "omit"));
  assert.ok(!JSON.stringify(log).includes("free_reduced") && !JSON.stringify(log).includes("3.9"), "no private context to MCP");
});

test("MCP: declined consent or an origin outside the peer policy means no request at all", async () => {
  for (const over of [{ consent: async () => false, manifest: { allowed_peers: ["https://tools.example"] } }, { consent: async () => true, manifest: { allowed_peers: [] } }]) {
    const log = [];
    const llm = scripted([(m, tools) => say("tools: " + tools.length)]);
    const rt = createRuntime({ siteOrigin: "https://site.example", llm, mcpFetch: fakeMcp(log), ...over });
    const out = await rt.run({ network: net, frontMan: "front", request: "x" });
    assert.equal(out.text, "tools: 0");
    assert.equal(log.length, 0);
  }
});

test("MCP: bad arguments are refused before the call; tool errors are reported", async () => {
  const log = [];
  const llm = scripted([toolCall("mcp_fafsa_dates", { year: "soon" }), (m) => say(m.at(-1).content)]);
  const rt = createRuntime({ siteOrigin: "https://site.example", manifest: { allowed_peers: ["https://tools.example"] }, llm, mcpFetch: fakeMcp(log), consent: async () => true });
  const out = await rt.run({ network: net, frontMan: "front", request: "x" });
  assert.match(out.text, /invalid arguments/);
  assert.ok(!log.some((l) => l.body.method === "tools/call"));
});
