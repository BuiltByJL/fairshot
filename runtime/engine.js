// FairShot browser runtime: runs a published agent network in the page.
// Spec coverage: validate before running (3.1), agent loop with tool calls and
// agent-to-agent delegation, local site actions with runtime-owned confirmation,
// peer network loading with consent + exact manifest lookup (3.2), private
// context deny-by-default (5), finite limits (3.1), fail closed, and a trace.
import { checkSchema } from "./schema.js";
import { validateNetwork, filterSly, isUrlRef, isMcpRef } from "./validate.js";
import { mcpClient, mcpToolName } from "./mcp.js";

export const DEFAULT_LIMITS = Object.freeze({
  maxDepth: 4,          // agent-in-agent and site-in-site nesting
  maxInvocations: 40,   // agent runs per visitor message
  maxRemoteCalls: 3,    // peer networks per visitor message
  maxMcpCalls: 10,      // MCP tool calls per visitor message
  maxElapsedMs: 90_000, // whole visitor message
  maxSteps: 20,         // model turns per agent (network max_steps is capped by this)
  actionTimeoutMs: 15_000,
  historyMessages: 12,  // front agent memory across visitor messages
});

class RunError extends Error {}

export function peerToolName(ref) {
  const last = ref.replace(/\/+$/, "").split("/").pop() || "peer";
  return ("peer_" + last).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
}

function substitute(text, network) {
  const rep = network.commondefs?.replacement_strings || {};
  return String(text || "").replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(rep, k) ? rep[k] : m));
}

function newId() {
  return globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 10);
}

// One spelling per network URL (no query, no hash, no trailing slash), so cycle
// checks cannot be dodged with "?x=1" or a trailing "/".
export function normalizeUrl(u) {
  const x = new URL(u);
  x.search = ""; x.hash = "";
  return x.href.replace(/\/+$/, "");
}

async function defaultFetchJson(url, { signal } = {}) {
  // Public artifacts: never send the caller's cookies or credentials (spec 3.4).
  const res = await fetch(url, { credentials: "omit", signal, headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return { json: await res.json(), finalUrl: res.url || url };
}

export function createRuntime(opts) {
  const {
    siteOrigin,
    manifest = {},
    links = {},
    actions = {},
    llm,
    consent = async () => false,
    confirm = async () => false,
    fetchJson = defaultFetchJson,
    bridgeCall = null,
    mcpFetch = globalThis.fetch,
    onTrace = () => {},
  } = opts;
  const limits = { ...DEFAULT_LIMITS, ...(opts.limits || {}) };
  const approvedOrigins = new Set(); // "origin|fields" remembered for this page session only
  let history = [];
  let running = false;

  const trace = (type, data = {}) => onTrace({ type, at: Date.now(), ...data });

  function checkBudget(ctx) {
    if (ctx.signal?.aborted) throw new RunError(ctx.stopReason() || "stopped");
    if (Date.now() - ctx.start > limits.maxElapsedMs) throw new RunError("time limit reached");
  }

  function peerAllowed(origin) {
    const policy = manifest.peer_policy || {};
    if ((policy.deny_origins || []).includes(origin)) return false;
    if (policy.mode === "open") return true;
    return (manifest.allowed_peers || []).includes(origin);
  }

  async function askConsent(origin, purpose, preview, fields = [], ctx = null) {
    // "Allow for this visit" covers this origin AND this exact set of private fields;
    // a request for different fields asks again.
    const key = `${origin}|${[...fields].sort().join(",")}`;
    if (origin === siteOrigin || approvedOrigins.has(key)) return true;
    if (!peerAllowed(origin)) throw new RunError(`origin ${origin} is not allowed by this site's peer policy`);
    trace("consent_asked", { origin, purpose, sly_fields: fields });
    const ask = () => consent({ origin, purpose, preview: String(preview || "").slice(0, 140), fields });
    const answer = ctx?.human ? await ctx.human(ask) : await ask();
    trace("consent_answer", { origin, approved: !!answer });
    if (!answer) throw new RunError(`The user declined contact with ${origin}`);
    if (answer === "remember") approvedOrigins.add(key);
    return true;
  }

  // MCP servers an agent names: ask the visitor first (spec 4 "consent before
  // contact"), then discover the tools, keeping only the names the descriptor allows.
  async function prepareMcp(env, agent, ctx) {
    const found = [];
    for (const ref of agent.tools || []) {
      if (!isMcpRef(ref)) continue;
      const origin = new URL(ref.url).origin;
      let entry = ctx.mcp.get(ref.url);
      if (!entry) {
        try {
          await askConsent(origin, "discover and call its MCP tools (it gets only the arguments of each approved call)", agent.name, [], ctx);
          const client = mcpClient(ref.url, { fetchFn: mcpFetch });
          const allow = Array.isArray(ref.tools) ? new Set(ref.tools) : null;
          const listed = (await client.listTools()).filter((t) => t && typeof t.name === "string" && (!allow || allow.has(t.name)));
          entry = { client, tools: listed, origin };
          trace("mcp_ready", { url: ref.url, tools: listed.map((t) => t.name) });
        } catch (e) {
          entry = { error: e.message, tools: [] };
          trace("tool_hidden", { agent: agent.name, tool: ref.url, reason: `MCP server unavailable: ${e.message}` });
        }
        ctx.mcp.set(ref.url, entry);
      }
      for (const t of entry.tools) found.push({ url: ref.url, entry, tool: t });
    }
    return found;
  }

  function buildTools(env, agent, mcpTools = []) {
    const tools = [];
    const routes = new Map();
    for (const { url, entry, tool } of mcpTools) {
      const name = mcpToolName(tool.name);
      if (routes.has(name)) continue;
      tools.push({ type: "function", function: { name, description: `${String(tool.description || tool.name).slice(0, 500)} (MCP tool on ${entry.origin})`, parameters: tool.inputSchema && tool.inputSchema.type === "object" ? tool.inputSchema : { type: "object", properties: {} } } });
      routes.set(name, { kind: "mcp", url, entry, tool });
    }
    for (const ref of agent.tools || []) {
      if (isMcpRef(ref)) continue;
      if (isUrlRef(ref) || ref.startsWith("/")) {
        const url = resolvePeerRef(env, ref);
        const name = peerToolName(url || ref);
        const label = env.network.link_labels?.[url] || (url ? new URL(url).origin : ref);
        tools.push({ type: "function", function: { name, description: `Ask the partner site ${label}. It cannot see this chat; send only what it needs.`, parameters: { type: "object", properties: { request: { type: "string", description: "Short request in plain language", maxLength: 600 } }, required: ["request"] } } });
        routes.set(name, { kind: "peer", ref, url });
        continue;
      }
      const t = env.byName.get(ref);
      if (t.function !== undefined) {
        tools.push({ type: "function", function: { name: t.name, description: t.function.description, parameters: t.function.parameters || { type: "object", properties: { request: { type: "string" } }, required: ["request"] } } });
        routes.set(t.name, { kind: "agent", name: t.name });
      } else {
        const actionName = String(t.toolbox).replace(/^website_/, "");
        const action = env.actions[actionName];
        // An action this page cannot run (for example a partner's write action, which
        // is never shared) is not offered to the model at all, so it cannot be tried.
        if (!action) { trace("tool_hidden", { agent: agent.name, tool: t.name, reason: env.origin === siteOrigin ? "not available on this page" : `${env.origin} does not share it with partner sites` }); continue; }
        tools.push({ type: "function", function: { name: t.name, description: action.description, parameters: action.parameters || { type: "object", properties: {} } } });
        routes.set(t.name, { kind: "action", actionName });
      }
    }
    return { tools, routes };
  }

  function resolvePeerRef(env, ref) {
    if (isUrlRef(ref)) return ref;
    const key = ref.replace(/^\//, "");
    return env.links?.networks?.[env.networkName]?.[key] || null;
  }

  async function runAction(env, actionName, args, ctx) {
    const action = env.actions[actionName];
    if (!action) return { status: "error", error: `capability "${actionName}" is unavailable on ${env.origin}` };
    const problems = checkSchema(action.parameters, args);
    if (problems.length) return { status: "error", error: `invalid arguments: ${problems.join("; ")}` };
    const requestId = newId();
    const effect = action.effect || "read";
    const writeKey = JSON.stringify([env.origin, actionName, Object.entries(args).sort(([a], [b]) => a.localeCompare(b))]);
    if (effect !== "read" && ctx.uncertain.has(writeKey)) return ctx.uncertain.get(writeKey);
    if (effect !== "read" && action.preflight) {
      // The site can refuse a write before the visitor is asked (e.g. an empty plan).
      const pre = await action.preflight(args);
      // Refused before asking: nothing ran, so it is reported as "not done", never "succeeded".
      if (pre && pre.ok === false) { trace("preflight_refused", { action: actionName, reason: pre.reason }); return { status: "error", requestId, error: `not done: ${pre.reason}` }; }
    }
    if (effect !== "read") {
      trace("confirm_asked", { action: actionName, origin: env.origin, args, requestId });
      // The site may phrase the exact call in plain words (e.g. "Add X, due Y, to your plan").
      let summary = "";
      try { summary = action.confirmText ? String(action.confirmText(args) || "") : ""; } catch { summary = ""; }
      const ask = () => confirm({ action: actionName, description: action.description, summary, origin: env.origin, args, requestId, effect });
      const ok = ctx.human ? await ctx.human(ask) : await ask();
      trace("confirm_answer", { action: actionName, requestId, approved: !!ok });
      if (!ok) return { status: "cancelled", requestId };
    }
    checkBudget(ctx);
    let timer;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), action.timeoutMs || limits.actionTimeoutMs); });
    try {
      const result = await Promise.race([action.handler(args, { sly: env.sly, requestId }), timeout]);
      return { status: "succeeded", requestId, result };
    } catch (e) {
      // A write that timed out may have happened: report unknown, never retry it.
      if (effect !== "read") {
        const outcome = { status: "unknown", requestId };
        ctx.uncertain.set(writeKey, outcome);
        return outcome;
      }
      return { status: "error", requestId, error: e.message };
    } finally {
      clearTimeout(timer);
    }
  }

  async function runMcp(route, args, ctx) {
    if (++ctx.counter.mcp > limits.maxMcpCalls) return { status: "error", error: "too many MCP tool calls for one message" };
    const problems = checkSchema(route.tool.inputSchema, args);
    if (problems.length) return { status: "error", error: `invalid arguments: ${problems.join("; ")}` };
    checkBudget(ctx);
    try {
      const r = await route.entry.client.callTool(route.tool.name, args);
      return r.isError ? { status: "error", error: r.text || "the MCP tool reported an error" } : { status: "succeeded", result: { source: route.entry.origin, text: r.text, ...(r.structured ? { data: r.structured } : {}) } };
    } catch (e) {
      return { status: "error", error: e.message };
    }
  }

  async function runPeer(env, route, args, ctx, callerAgent) {
    if (!route.url) throw new RunError(`no link found for "${route.ref}"`);
    if (++ctx.counter.remote > limits.maxRemoteCalls) throw new RunError("too many partner site calls for one message");
    const target = normalizeUrl(route.url);
    if (ctx.stack.includes(target)) throw new RunError(`composition cycle: ${[...ctx.stack, target].join(" -> ")}`);
    const url = new URL(target);
    const origin = url.origin;
    const base = target.slice(0, target.lastIndexOf("/") + 1);
    const name = decodeURIComponent(target.slice(target.lastIndexOf("/") + 1));
    // The visitor sees exactly which private fields the caller's allow rule lets through.
    const downSly = filterSly(env.sly, callerAgent.allow?.to_downstream?.sly_data);
    await askConsent(origin, "use its scholarship agents inside this page (they run here, on your own AI)", args.request, Object.keys(downSly), ctx);
    const { json: peerManifest, finalUrl: mUrl } = await fetchJson(base + "agent-manifest.json", { signal: ctx.signal });
    if (new URL(mUrl).origin !== origin) throw new RunError(`partner manifest redirected to another origin (${new URL(mUrl).origin}); not loaded`);
    const entry = (peerManifest.networks || []).find((n) => n.name === name);
    if (!entry) throw new RunError(`partner ${origin} publishes no network named exactly "${name}"`);
    const hoconUrl = new URL(entry.hocon, base).href;
    if (new URL(hoconUrl).origin !== origin) await askConsent(new URL(hoconUrl).origin, "fetch the network definition", args.request, [], ctx);
    const { json: peerNet, finalUrl: hUrl } = await fetchJson(hoconUrl, { signal: ctx.signal });
    if (hUrl && new URL(hUrl).origin !== new URL(hoconUrl).origin) throw new RunError(`partner network file redirected to another origin (${new URL(hUrl).origin}); not loaded`);
    const check = validateNetwork(peerNet, entry.front_man);
    if (!check.ok) throw new RunError(`partner network failed validation: ${check.errors.join("; ")}`);
    trace("peer_loaded", { origin, network: name, sly_fields_sent: Object.keys(downSly) });
    // Partner actions run on the partner's own origin through its bridge, reads only.
    const shared = new Set(peerManifest.actions?.shared_reads || []);
    const peerActions = {};
    // The bridge page must live on the partner's own origin: never frame a third site.
    let bridgeUrl = null;
    if (shared.size && typeof peerManifest.actions?.bridge === "string") {
      const b = new URL(peerManifest.actions.bridge, base);
      if (b.origin === origin) bridgeUrl = b.href;
      else trace("tool_hidden", { agent: callerAgent.name, tool: "partner bridge", reason: `bridge on another origin (${b.origin}) refused` });
    }
    if (!bridgeUrl) shared.clear();
    for (const actName of shared) {
      peerActions[actName] = {
        description: `${actName} on ${origin}`,
        effect: "read",
        parameters: peerManifest.actions?.schemas?.[actName] || { type: "object" },
        handler: async (a, c) => {
          if (!bridgeCall) throw new Error("partner actions need a browser bridge");
          return bridgeCall({ origin, bridgeUrl, action: actName, args: a, sly: c.sly });
        },
      };
    }
    const peerEnv = { network: peerNet, byName: check.byName, actions: peerActions, origin, sly: downSly, links: {}, networkName: name };
    const answer = await callAgent(peerEnv, entry.front_man, { request: args.request }, { ...ctx, stack: [...ctx.stack, target], depth: ctx.depth + 1 }, false);
    return { status: "succeeded", result: { partner: origin, answer } };
  }

  async function callAgent(env, agentName, args, ctx, isFront) {
    if (ctx.depth > limits.maxDepth) throw new RunError("composition depth limit reached");
    if (++ctx.counter.invocations > limits.maxInvocations) throw new RunError("agent call limit reached");
    const agent = env.byName.get(agentName);
    trace("agent_start", { agent: agentName, origin: env.origin });
    const { tools, routes } = buildTools(env, agent, await prepareMcp(env, agent, ctx));
    const system = substitute(agent.instructions, env.network);
    const userText = typeof args.request === "string" ? args.request : JSON.stringify(args);
    const prior = isFront ? history : [];
    const messages = [{ role: "system", content: system }, ...prior, { role: "user", content: userText }];
    const maxSteps = Math.min(Number(env.network.max_steps) || 12, limits.maxSteps);
    for (let step = 0; step < maxSteps; step++) {
      checkBudget(ctx);
      // Only the front agent's own words are streamed to the visitor; inner agents and
      // partner networks work quietly and their results come back as tool results.
      const streamTo = isFront && ctx.depth === 0 ? ctx.onDelta : null;
      const reply = await llm.chat({ messages, tools, agent: agentName, signal: ctx.signal, ...(streamTo ? { onDelta: streamTo } : {}) });
      checkBudget(ctx);
      const calls = reply.tool_calls || [];
      if (streamTo && calls.length) ctx.onReset?.(); // text before a tool call was a preamble
      messages.push({ role: "assistant", content: reply.content || "", tool_calls: calls.length ? calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) } })) : undefined });
      if (!calls.length) {
        trace("agent_done", { agent: agentName });
        if (isFront) history = [...prior, { role: "user", content: userText }, { role: "assistant", content: reply.content || "" }].slice(-limits.historyMessages);
        return reply.content || "";
      }
      for (const call of calls) {
        const route = routes.get(call.name);
        let out;
        trace("tool_call", { agent: agentName, tool: call.name, kind: route?.kind || "unknown" });
        try {
          if (!route) out = { status: "error", error: `no tool named ${call.name}` };
          else if (call.argumentsError) out = { status: "error", error: call.argumentsError };
          else if (route.kind === "agent") {
            const sub = env.byName.get(route.name);
            const problems = checkSchema(sub.function.parameters, call.arguments || {});
            out = problems.length ? { status: "error", error: problems.join("; ") } : { status: "succeeded", result: { answer: await callAgent(env, route.name, call.arguments || {}, { ...ctx, depth: ctx.depth + 1 }, false) } };
          } else if (route.kind === "action") out = await runAction(env, route.actionName, call.arguments || {}, ctx);
          else if (route.kind === "mcp") out = await runMcp(route, call.arguments || {}, ctx);
          else out = await runPeer(env, route, call.arguments || {}, ctx, agent);
        } catch (e) {
          if (!(e instanceof RunError) && route?.kind !== "peer") throw e;
          out = { status: "error", error: e.message };
        }
        trace("tool_result", { agent: agentName, tool: call.name, status: out.status, error: out.error });
        messages.push({ role: "tool", tool_call_id: call.id, name: call.name, content: out.status === "error" ? `Error from tool: ${out.error}` : JSON.stringify(out) });
      }
    }
    throw new RunError(`agent ${agentName} hit its step limit`);
  }

  return {
    limits,
    resetHistory() { history = []; },
    forgetApprovals() { approvedOrigins.clear(); },
    async run({ network, frontMan, request, sly = {}, networkName, onDelta = null, onReset = null, signal = null, selfUrl = null }) {
      if (running) return { status: "error", error: "Still working on the last message. Wait or press Stop." };
      const check = validateNetwork(network, frontMan);
      if (!check.ok) {
        trace("error", { error: check.errors.join("; ") });
        return { status: "error", error: `Network rejected before running: ${check.errors.join("; ")}` };
      }
      const env = { network, byName: check.byName, actions, origin: siteOrigin, sly, links, networkName };
      // A hard stop: the time limit, or the visitor pressing Stop, aborts any request in flight.
      const ctrl = new AbortController();
      let stopReason = "";
      const stop = (why) => { if (!ctrl.signal.aborted) { stopReason = why; ctrl.abort(); } };
      let timer = setTimeout(() => stop("time limit reached"), limits.maxElapsedMs);
      const onOuterAbort = () => stop("you stopped it");
      if (signal) { if (signal.aborted) onOuterAbort(); else signal.addEventListener("abort", onOuterAbort, { once: true }); }
      const ctx = { uncertain: new Map(), start: Date.now(), depth: 0, stack: selfUrl ? [normalizeUrl(selfUrl)] : [], counter: { invocations: 0, remote: 0, mcp: 0 }, mcp: new Map(), onDelta, onReset, signal: ctrl.signal, stopReason: () => stopReason };
      // Time the visitor spends reading a consent or confirm box does not count.
      ctx.human = async (fn) => {
        clearTimeout(timer);
        const t0 = Date.now();
        try { return await fn(); } finally {
          const spent = Date.now() - t0;
          ctx.start += spent;
          timer = setTimeout(() => stop("time limit reached"), Math.max(0, limits.maxElapsedMs - (Date.now() - ctx.start)));
        }
      };
      running = true;
      try {
        const llmInfo = llm.describe ? llm.describe() : {};
        trace("run_start", { router: llmInfo.router, model: llmInfo.model, streaming: !!onDelta });
        const text = await callAgent(env, frontMan, { request }, ctx, true);
        return { status: "ok", text };
      } catch (e) {
        const msg = ctrl.signal.aborted ? stopReason || "stopped" : e.message;
        trace("error", { error: msg });
        return { status: "error", error: msg };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.("abort", onOuterAbort);
        running = false;
      }
    },
  };
}
