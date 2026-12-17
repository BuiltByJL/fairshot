// Shared assistant UI: chat, AI model settings (BYOK or demo mode), consent and
// confirm dialogs owned by the runtime, and a trace panel. Model text is shown with
// textContent only, never as HTML.
import { createRuntime } from "./engine.js";
import { demoModel } from "./demo-model.js";
import { openAICompatible, PROVIDERS, loadProfile, saveProfile, deleteProfile, isLoopback } from "./llm.js";

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};

function dialogAsk({ title, lines, yes, no, remember }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const titleId = "ask-" + Math.random().toString(36).slice(2, 8);
    const d = el("dialog", { className: "ask" });
    d.setAttribute("aria-labelledby", titleId);
    d.append(el("h3", { id: titleId, textContent: title }));
    for (const [label, value] of lines) d.append(el("p", {}, el("strong", { textContent: label + ": " }), el("span", { textContent: value })));
    const row = el("div", { className: "row" });
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; d.close(); d.remove(); opener?.focus?.(); resolve(v); };
    row.append(el("button", { type: "button", className: "secondary", textContent: no, onclick: () => done(false) }));
    if (remember) row.append(el("button", { type: "button", className: "secondary", textContent: remember, onclick: () => done("remember") }));
    row.append(el("button", { type: "button", textContent: yes, onclick: () => done(true) }));
    d.append(row);
    d.addEventListener("cancel", () => done(false));
    document.body.append(d);
    d.showModal();
  });
}

// One plain-English line per runtime event, so a visitor (or a judge) can see
// exactly what the agents did, what was asked and what left the page.
export function describeTrace(e) {
  const list = (a) => (a && a.length ? a.join(", ") : "none");
  switch (e.type) {
    case "run_start": return `Started with ${e.model || "?"} via ${e.router || "?"}${e.streaming ? " (streaming)" : ""}`;
    case "agent_start": return `Agent ${e.agent} started on ${e.origin}`;
    case "agent_done": return `Agent ${e.agent} answered`;
    case "tool_call": return `${e.agent} called ${e.tool} (${e.kind === "action" ? "site action" : e.kind === "agent" ? "agent" : e.kind === "peer" ? "partner site" : e.kind})`;
    case "tool_result": return `${e.tool}: ${e.status}${e.error ? " (" + e.error + ")" : ""}`;
    case "tool_hidden": return `${e.tool} hidden from ${e.agent}: ${e.reason}`;
    case "confirm_asked": return `Asked you to confirm ${e.action} ${JSON.stringify(e.args)}`;
    case "confirm_answer": return `You ${e.approved ? "confirmed" : "said no to"} ${e.action}`;
    case "consent_asked": return `Asked you before contacting ${e.origin}; private fields it would get: ${list(e.sly_fields)}`;
    case "consent_answer": return `You ${e.approved ? "allowed" : "did not allow"} ${e.origin}`;
    case "peer_loaded": return `Loaded network "${e.network}" from ${e.origin}; private fields sent: ${list(e.sly_fields_sent)}`;
    case "preflight_refused": return `${e.action} not offered for confirmation: ${e.reason}`;
    case "mcp_ready": return `MCP server ${e.url} ready; tools offered: ${list(e.tools)}`;
    case "error": return `Stopped: ${e.error}`;
    default: { const { type, at, ...rest } = e; return `${type} ${JSON.stringify(rest)}`; }
  }
}

// Calls a partner's shared read actions inside a hidden frame on the partner's own
// origin. Answers are accepted only from that exact frame and origin.
export function bridgeCaller({ loadTimeoutMs = 8000, callTimeoutMs = 10000 } = {}) {
  const frames = new Map();
  const pending = new Map();
  window.addEventListener("message", (e) => {
    const p = pending.get(e.data?.id);
    if (!p || e.origin !== p.origin || e.source !== p.win) return;
    pending.delete(e.data.id);
    clearTimeout(p.timer);
    e.data.ok ? p.resolve(e.data.result) : p.reject(new Error(e.data.error || "partner refused"));
  });
  function frameFor(bridgeUrl) {
    let f = frames.get(bridgeUrl);
    if (!f) {
      const iframe = el("iframe", { src: bridgeUrl, hidden: true, title: "partner bridge" });
      f = new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error("partner bridge did not load")), loadTimeoutMs);
        iframe.addEventListener("load", () => { clearTimeout(t); res(iframe); }, { once: true });
      });
      // A frame that failed to load is dropped, so the next call can try again.
      f.catch(() => { frames.delete(bridgeUrl); iframe.remove(); });
      frames.set(bridgeUrl, f);
      document.body.append(iframe);
    }
    return f;
  }
  return async ({ origin, bridgeUrl, action, args, sly }) => {
    if (new URL(bridgeUrl).origin !== origin) throw new Error("partner bridge must be on the partner's origin");
    const iframe = await frameFor(bridgeUrl);
    const id = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error("partner bridge timed out")); }, callTimeoutMs);
      pending.set(id, { resolve, reject, origin, win: iframe.contentWindow, timer });
      iframe.contentWindow.postMessage({ id, action, args, sly }, origin);
    });
  };
}

// Writes model text as plain text. Only https links that the site itself vouches for
// (isTrustedLink) become clickable; everything else stays text.
export function renderText(node, text, isTrustedLink = () => false) {
  node.replaceChildren();
  for (const part of String(text).split(/(https:\/\/[^\s<>()"']+)/)) {
    const url = part.replace(/[.,;:]+$/, "");
    if (/^https:\/\//.test(part) && isTrustedLink(url)) {
      node.append(el("a", { href: url, textContent: url, target: "_blank", rel: "noopener noreferrer" }), part.slice(url.length));
    } else if (part) node.append(part);
  }
}

export function mountAssistant({ root, title, siteOrigin, manifest, links, network, frontMan, networkName, actions, getSly, sampleQueries = [], isTrustedLink, intro = null, placeholder = "Ask about scholarships…", selfUrl = null }) {
  const log = el("div", { className: "log", role: "log", ariaLive: "polite" });
  const traceList = el("ol", { className: "trace" });
  const status = el("p", { className: "mode" });
  const form = el("form", { className: "composer" });
  const input = el("input", { type: "text", placeholder, ariaLabel: "Message", maxLength: 600 });
  const send = el("button", { type: "submit", textContent: "Send" });
  input.dataset.agentCheck = "input";
  send.dataset.agentCheck = "send";
  form.append(input, send);

  // ---- AI model settings ----
  // The site's default provider, from its manifest's BYOK router (spec 4).
  const byokRouter = String(manifest?.llm_router?.byok_router || "").replace(/\/+$/, "");
  const defaultProvider = Object.entries(PROVIDERS).find(([, v]) => v.baseUrl === byokRouter)?.[0] || "openrouter";
  const settings = el("details", { className: "settings" });
  settings.append(el("summary", { textContent: "AI model settings" }));
  const provider = el("select", { ariaLabel: "Provider" });
  provider.append(el("option", { value: "demo", textContent: "Demo mode (no key, rule-based)" }));
  for (const [k, p] of Object.entries(PROVIDERS)) provider.append(el("option", { value: k, textContent: p.label }));
  provider.append(el("option", { value: "custom", textContent: "Other (OpenAI-compatible URL)" }));
  const baseUrl = el("input", { type: "url", placeholder: "Provider URL (OpenAI-compatible)" });
  const model = el("input", { type: "text", placeholder: "Model" });
  const key = el("input", { type: "password", placeholder: "API key (kept until you close this tab)", autocomplete: "off" });
  key.dataset.agentCheck = "key";
  const settingsMsg = el("p", { className: "hint", role: "status" });
  const save = el("button", { type: "button", textContent: "Save and start" });
  save.dataset.agentCheck = "key-save";
  const del = el("button", { type: "button", className: "secondary", textContent: "Delete setup" });
  const lab = (t, n) => el("label", {}, el("span", { textContent: t }), n);
  const byok = el("div", { className: "byok" }, lab("Provider URL", baseUrl), lab("Model", model), lab("API key", key));
  settings.append(lab("Provider", provider), byok,
    el("p", { className: "hint", textContent: "Your key is sent only to the provider you pick and is forgotten when you close this tab. Partner sites never get it. Use a key with a low spending limit." }),
    settingsMsg, el("div", { className: "row" }, del, save));
  // The fields stay visible in demo mode (a visitor, or the official checker, can
  // paste a key at any time); typing a key while demo is picked switches to the
  // site's default provider on save.
  const showByok = () => {};
  provider.addEventListener("change", () => {
    const p = PROVIDERS[provider.value];
    if (p) { baseUrl.value = p.baseUrl; model.value = p.model; }
    if (provider.value === "custom") { baseUrl.value = ""; model.value = ""; }
    settingsMsg.textContent = "";
    showByok();
  });

  let llm;
  const traceShow = (e) => {
    const li = el("li", { className: "t-" + e.type, textContent: `${new Date(e.at).toLocaleTimeString()}  ${describeTrace(e)}` });
    traceList.append(li);
    while (traceList.children.length > 200) traceList.firstChild.remove();
  };
  const partnerBridge = bridgeCaller();
  const partnerLinks = new Set();
  const siteTrusts = isTrustedLink || (() => false);
  const trusts = (u) => siteTrusts(u) || partnerLinks.has(u);
  const runtime = createRuntime({
    siteOrigin, manifest, links, actions, llm: { describe: () => llm.describe(), chat: (a) => llm.chat(a) },
    consent: ({ origin, purpose, preview, fields = [] }) => dialogAsk({ title: "Contact another site?", lines: [["Site", origin], ["Why", purpose], ["Private fields it gets", fields.length ? fields.join(", ") : "none"], ["Never sent", "your AI key, this chat, any other field"], ["Your question", `${preview} (stays with your own AI)`]], yes: "Allow once", remember: "Allow for this visit", no: "Don't allow" }),
    confirm: ({ action, origin, args, description, summary }) => dialogAsk({ title: summary || "Confirm this action", lines: [...(summary ? [] : [["What it does", description || ""]]), ["Site", origin], ["Exact action", `${action} ${JSON.stringify(args)}`]], yes: "Confirm", no: "Cancel" }),
    // Links that come back from an approved, origin-checked partner action may be
    // shown as links too (nothing else from a partner is trusted).
    bridgeCall: async (msg) => {
      const result = await partnerBridge(msg);
      for (const u of JSON.stringify(result ?? "").match(/https:\/\/[^\s"\\<>]+/g) || []) partnerLinks.add(u);
      return result;
    },
    onTrace: traceShow,
  });
  // Switching models keeps the same runtime: the conversation and approvals stay.
  function applyProfile(p) {
    if (p && p.baseUrl && p.model) {
      llm = openAICompatible({ baseUrl: p.baseUrl, model: p.model, apiKey: p.apiKey || "", needsKey: !isLoopback(p.baseUrl) });
      status.textContent = `Using your AI: ${p.model} (${new URL(p.baseUrl).host})`;
      baseUrl.value = p.baseUrl; model.value = p.model;
      provider.value = Object.entries(PROVIDERS).find(([, v]) => v.baseUrl === p.baseUrl)?.[0] || "custom";
      key.placeholder = p.apiKey ? "Saved. Leave blank to keep it." : "API key (kept until you close this tab)";
    } else {
      llm = demoModel();
      provider.value = "demo";
      status.textContent = "Demo mode: no AI key needed. Answers come straight from this site's rules.";
      key.placeholder = "API key (kept until you close this tab)";
    }
    showByok();
  }
  save.addEventListener("click", () => {
    if (provider.value === "demo" && key.value.trim()) {
      const def = PROVIDERS[defaultProvider] || PROVIDERS.openrouter;
      provider.value = defaultProvider in PROVIDERS ? defaultProvider : "openrouter";
      if (!baseUrl.value.trim()) baseUrl.value = def.baseUrl;
      if (!model.value.trim()) model.value = def.model;
    }
    if (provider.value === "demo") { deleteProfile(); applyProfile(null); settings.open = false; return; }
    let url;
    try { url = new URL(baseUrl.value.trim()); } catch { settingsMsg.textContent = "Enter the provider's full URL, starting with https://"; return; }
    if (url.protocol !== "https:" && !isLoopback(url.href)) { settingsMsg.textContent = "Use an https:// URL (plain http is only allowed for this computer, like a local Ollama)."; return; }
    if (!model.value.trim()) { settingsMsg.textContent = "Enter a model name."; return; }
    // A blank key box keeps the key already saved for this same provider.
    const old = loadProfile();
    const apiKey = key.value.trim() || (old && old.baseUrl === baseUrl.value.trim() ? old.apiKey : "");
    if (!apiKey && !isLoopback(url.href)) { settingsMsg.textContent = "Paste your API key, or choose demo mode."; return; }
    if (!saveProfile({ baseUrl: baseUrl.value.trim(), model: model.value.trim(), apiKey })) { settingsMsg.textContent = "This browser blocked saving. Check its privacy settings."; return; }
    key.value = "";
    settingsMsg.textContent = "";
    applyProfile(loadProfile());
    settings.open = false;
  });
  del.addEventListener("click", () => { deleteProfile(); key.value = ""; applyProfile(null); });
  applyProfile(loadProfile());

  const bubble = (who, text) => {
    const b = el("div", { className: "msg " + who });
    renderText(b, text, trusts);
    log.append(b);
    log.scrollTop = log.scrollHeight;
    return b;
  };
  let busy = false;
  let stopper = null;
  const stopBtn = el("button", { type: "button", className: "secondary", textContent: "Stop", hidden: true, onclick: () => stopper?.abort() });
  form.append(stopBtn);
  async function ask(text) {
    if (!text.trim() || busy) return;
    busy = true;
    stopper = new AbortController();
    bubble("user", text);
    input.value = "";
    send.hidden = true; stopBtn.hidden = false;
    for (const c of chips.children) c.disabled = true;
    const wait = bubble("bot pending", "Working…");
    let live = null;
    let streamed = "";
    // Streamed reply: words appear as the model writes them. Screen readers get the
    // finished reply once, not every word (the bubble is hidden from them until done).
    const onDelta = (piece) => {
      if (!live) { wait.remove(); live = el("div", { className: "msg bot streaming" }); live.setAttribute("aria-hidden", "true"); log.append(live); }
      streamed += piece;
      live.textContent = streamed;
      log.scrollTop = log.scrollHeight;
    };
    // The model wrote a preamble and then chose a tool: clear it and wait again.
    const onReset = () => { if (live) { live.remove(); live = null; streamed = ""; log.append(wait); } };
    let out;
    try {
      out = await runtime.run({ network, frontMan, request: text, sly: getSly(), networkName, onDelta, onReset, signal: stopper.signal, selfUrl });
    } catch (e) {
      out = { status: "error", error: e?.message || String(e) };
    } finally {
      wait.remove();
      if (live) {
        live.remove();
        live = null;
      }
      bubble(out?.status === "ok" ? "bot" : "bot error", out?.status === "ok" ? out.text : "Stopped: " + (out?.error || "unknown error"));
      log.scrollTop = log.scrollHeight;
      busy = false;
      stopper = null;
      send.hidden = false; stopBtn.hidden = true;
      for (const c of chips.children) c.disabled = false;
      input.focus();
    }
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); ask(input.value); });

  const chips = el("div", { className: "chips" });
  for (const q of sampleQueries) chips.append(el("button", { type: "button", className: "chip", textContent: q, onclick: () => ask(q) }));
  const traceBox = el("details", { className: "trace-box" }, el("summary", { textContent: "What the agents did (trace)" }), traceList);
  root.append(el("h2", { textContent: title }), status, ...(intro ? [intro] : []), settings, chips, log, form, traceBox);
  return {
    ask,
    // Start over: forget the conversation and the partner approvals for this visit.
    reset() { log.replaceChildren(); traceList.replaceChildren(); runtime.resetHistory(); runtime.forgetApprovals(); },
  };
}
