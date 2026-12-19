// Minimal MCP client for the browser (Streamable HTTP transport, JSON-RPC 2.0).
// Spec 3.1 "Support MCP as the baseline interface for tools and data" and 4 "MCP
// disclosure": an MCP server receives only the model's tool arguments for an approved
// call. Never private context, never the visitor's AI key, never cookies.
const PROTOCOL = "2025-11-25";

export function mcpClient(url, { fetchFn = globalThis.fetch, timeoutMs = 15000, signal } = {}) {
  let session = null;
  let nextId = 1;
  let ready = null;

  async function post(body, expectReply = true) {
    signal?.throwIfAborted();
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetchFn(url, {
        method: "POST",
        credentials: "omit", redirect: "error",
        signal: signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl?.signal,
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": PROTOCOL, ...(session ? { "Mcp-Session-Id": session } : {}) },
        body: JSON.stringify(body),
      });
      const sid = res.headers?.get?.("mcp-session-id");
      if (sid) session = sid;
      if (!expectReply) return null;
      if (!res.ok) throw new Error(`MCP server answered HTTP ${res.status}`);
      const type = (res.headers?.get?.("content-type") || "").toLowerCase();
      const msg = type.includes("text/event-stream") ? await fromEventStream(res, body.id) : await res.json();
      if (msg?.error) throw new Error(`MCP error: ${String(msg.error.message || msg.error).slice(0, 200)}`);
      return msg?.result;
    } catch (e) {
      if (e?.name === "AbortError") throw new Error("MCP server timed out");
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const rpc = (method, params = {}) => post({ jsonrpc: "2.0", id: nextId++, method, params });

  async function init() {
    if (!ready) {
      ready = (async () => {
        await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "fairshot-runtime", version: "2.0" } });
        await post({ jsonrpc: "2.0", method: "notifications/initialized" }, false);
      })();
      ready.catch(() => { ready = null; });
    }
    return ready;
  }

  return {
    async listTools() {
      await init();
      const out = [];
      let cursor;
      for (let page = 0; page < 5; page++) { // bounded
        const r = await rpc("tools/list", cursor ? { cursor } : {});
        out.push(...(r?.tools || []));
        if (!r?.nextCursor) break;
        cursor = r.nextCursor;
      }
      return out;
    },
    async callTool(name, args) {
      await init();
      const r = await rpc("tools/call", { name, arguments: args || {} });
      const text = (r?.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n").slice(0, 6000);
      return { isError: !!r?.isError, text, structured: r?.structuredContent };
    },
  };
}

async function fromEventStream(res, id) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      try { const msg = JSON.parse(line.slice(5).trim()); if (msg.id === id) { reader.cancel?.(); return msg; } } catch { /* skip */ }
    }
    if (done) break;
  }
  throw new Error("MCP server closed the stream without an answer");
}

export function mcpToolName(name) {
  return ("mcp_" + String(name)).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
}
