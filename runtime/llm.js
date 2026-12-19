// Pluggable inference (spec 4). An OpenAI-compatible chat client for BYOK, and
// profile storage. The key is attached ONLY to requests to the chosen router; it is
// never put in prompts, URLs, traces or partner requests.
// Streaming (spec 3.1 "support model streaming"): when the caller passes onDelta, the
// client asks for a streamed reply (server-sent events) and hands each text piece to
// onDelta as it arrives. Tool calls arriving in pieces are joined before they are used.
export const PROVIDERS = {
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini" },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  otari: { label: "Otari", baseUrl: "https://api.otari.ai/api/v1", model: "alibaba/qwen3.8-flash" },
  ollama: { label: "Ollama (this computer)", baseUrl: "http://localhost:11434/v1", model: "llama3.2" },
};

export function openAICompatible({ baseUrl, model, apiKey = "", fetchFn = globalThis.fetch, needsKey = true, stream = true }) {
  const router = String(baseUrl || "").replace(/\/+$/, "");
  return {
    describe: () => ({ router, model, streaming: stream }),
    async chat({ messages, tools, onDelta, signal }) {
      if (!router || !model) throw new Error("Setup needed: choose a provider URL and model in AI model settings.");
      if (needsKey && !apiKey) throw new Error("Setup needed: paste your API key in AI model settings, or switch to demo mode.");
      const wantStream = stream && typeof onDelta === "function";
      const body = { model, messages: messages.map(clean), tools: tools.length ? tools : undefined, ...(wantStream ? { stream: true } : {}) };
      const res = await fetchFn(router + "/chat/completions", {
        method: "POST",
        credentials: "omit", redirect: "error",
        signal,
        headers: { "Content-Type": "application/json", ...(wantStream ? { Accept: "text/event-stream" } : {}), ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`The AI provider answered HTTP ${res.status}. Check the key, model and URL.`);
      const type = (res.headers?.get?.("content-type") || "").toLowerCase();
      // Some providers ignore stream:true and send plain JSON; accept both.
      if (wantStream && res.body && type.includes("text/event-stream")) return readStream(res.body, onDelta);
      const data = await res.json();
      // Some routers answer HTTP 200 with an error body.
      if (data?.error) throw new Error(`The AI provider sent an error: ${String(data.error.message || data.error).slice(0, 200)}`);
      const msg = data.choices?.[0]?.message || {};
      if (wantStream && msg.content) onDelta(msg.content);
      return {
        content: msg.content || "",
        tool_calls: (msg.tool_calls || []).map((c, i) => toCall(c.id || `call_${i}`, c.function?.name, c.function?.arguments)),
      };
    },
  };
}

// Reads an OpenAI-style server-sent event stream. Exported for tests.
export async function readStream(body, onDelta = () => {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let complete = false;
  let buf = "";
  let content = "";
  const calls = []; // by index: { id, name, args }
  const handle = (line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === "[DONE]") { complete = true; return; }
    let ev;
    try { ev = JSON.parse(payload); } catch { throw new Error("Malformed provider stream."); }
    if (ev.choices?.[0]?.finish_reason != null) complete = true;
    if (ev.error) throw new Error(`The AI provider sent an error: ${String(ev.error.message || ev.error).slice(0, 200)}`);
    const delta = ev.choices?.[0]?.delta || {};
    if (typeof delta.content === "string" && delta.content) { content += delta.content; onDelta(delta.content); }
    for (const tc of delta.tool_calls || []) {
      // No index: a new id starts a new call, otherwise the piece belongs to the last one.
      const i = Number.isInteger(tc.index) ? tc.index : tc.id && calls.at(-1)?.id && calls.at(-1).id !== tc.id ? calls.length : Math.max(0, calls.length - 1);
      const c = (calls[i] ||= { id: "", name: "", args: "" });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.name += tc.function.name;
      if (tc.function?.arguments) c.args += tc.function.arguments;
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        handle(line);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) handle(buf.trim());
    if (!complete) throw new Error("The provider stream ended before the reply was complete.");
  } catch (e) {
    try { await reader.cancel(); } catch { /* already closed */ }
    if (e?.name === "AbortError") throw e;
    throw e instanceof Error ? e : new Error(String(e));
  }
  return {
    content,
    tool_calls: calls.filter(Boolean).map((c, i) => toCall(c.id || `call_${i}`, c.name, c.args)),
  };
}

function clean(m) {
  const out = { role: m.role, content: m.content ?? "" };
  if (m.tool_calls) out.tool_calls = m.tool_calls;
  if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
  return out;
}

// A tool call whose arguments are not valid JSON is marked, never silently run as {}.
function toCall(id, name, raw) {
  if (raw && typeof raw === "object") return { id, name, arguments: raw };
  try {
    const v = JSON.parse(raw || "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
    return { id, name, arguments: v };
  } catch {
    return { id, name, arguments: {}, argumentsError: "the model sent tool arguments that are not valid JSON" };
  }
}

// Kept in sessionStorage: the key is forgotten when the tab closes (safer on shared
// school computers). "Delete setup" removes it at once.
const KEY = "fairshot.ai-profile";
export function loadProfile(storage) {
  try { return JSON.parse((storage ?? globalThis.sessionStorage).getItem(KEY) || "null"); } catch { return null; }
}
export function saveProfile(profile, storage) {
  try { (storage ?? globalThis.sessionStorage).setItem(KEY, JSON.stringify({ baseUrl: profile.baseUrl, model: profile.model, apiKey: profile.apiKey })); return true; } catch { return false; }
}
export function deleteProfile(storage) {
  try { (storage ?? globalThis.sessionStorage).removeItem(KEY); } catch { /* storage blocked */ }
}

// Loopback hosts may skip the key (a local Ollama). Parsed, not substring-matched.
export function isLoopback(url) {
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname); } catch { return false; }
}

// Match connect-src on both desks. CSP cannot name a literal IPv6 host.
export function providerUrlAllowed(url) {
  return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
}
