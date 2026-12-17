// Safety self-test: runs the spec's failure cases through the REAL runtime on this
// page, with a scripted stand-in model (no AI, no network, nothing saved), and
// reports what the runtime did. Visitors and judges can run it from the page.
// createRuntime is passed in (the page serves the runtime at /runtime/).
import { createSiteActions } from "../site-actions.js";

const script = (steps) => {
  let i = 0;
  return { describe: () => ({ router: "self-test script", model: "none" }), async chat() { const s = steps[i++]; return typeof s === "function" ? s() : s || { content: "done", tool_calls: [] }; } };
};
const call = (name, args = {}) => ({ content: "", tool_calls: [{ id: "t" + Math.random().toString(36).slice(2, 7), name, arguments: args }] });

export async function runSelfTests({ createRuntime, network, manifest, data, frontMan = "fairshot_desk" }) {
  const results = [];
  const scratch = () => ({ plan: [] }); // never the visitor's real plan
  const base = (llm, extra = {}) => createRuntime({ siteOrigin: "https://self-test.invalid", manifest, actions: createSiteActions({ data, store: extra.store || scratch() }), llm, ...extra });
  const check = async (name, expect, fn) => {
    try { const { ok, detail } = await fn(); results.push({ name, expect, ok, detail }); }
    catch (e) { results.push({ name, expect, ok: false, detail: "test crashed: " + e.message }); }
  };

  await check("Broken network is rejected before any model call", "Network rejected, model never called", async () => {
    let calls = 0;
    const bad = structuredClone(network);
    bad.tools[0].tools = [...bad.tools[0].tools, "ghost_agent"];
    const out = await base({ describe: () => ({}), chat: async () => { calls++; return { content: "x", tool_calls: [] }; } }).run({ network: bad, frontMan, request: "hi" });
    return { ok: out.status === "error" && calls === 0, detail: out.error };
  });

  await check("A runaway agent loop hits a hard limit", "Stopped with a visible limit error", async () => {
    const rt = base(script(Array(200).fill(() => call("eligibility_checker", { request: "again" }))));
    rt.limits.maxInvocations = 6;
    const out = await rt.run({ network, frontMan, request: "loop" });
    return { ok: out.status === "error" && /limit/.test(out.error), detail: out.error };
  });

  await check("A change you decline never happens", "Plan unchanged after 'Cancel'", async () => {
    const store = scratch();
    const rt = base(script([call("website_add_to_plan", { id: data.scholarships[0].id }), { content: "ok", tool_calls: [] }]), { store, confirm: async () => false });
    await rt.run({ network, frontMan, request: "add" });
    return { ok: store.plan.length === 0, detail: store.plan.length === 0 ? "the test plan (not yours) is still empty" : "the test plan changed" };
  });

  await check("Bad tool arguments are refused before the site code runs", "Arguments rejected by the schema", async () => {
    const store = scratch();
    let seen = "";
    await createRuntime({ siteOrigin: "https://self-test.invalid", manifest, actions: createSiteActions({ data, store }), confirm: async () => true,
      llm: { describe: () => ({}), i: 0, async chat({ messages }) { if (this.i++ === 0) return call("website_add_to_plan", { id: "X", sneaky: true }); seen = messages.at(-1).content; return { content: "done", tool_calls: [] }; } } }).run({ network, frontMan, request: "x" });
    return { ok: /invalid arguments/.test(seen) && store.plan.length === 0, detail: seen.replace(/^Error from tool:\s*/, "") };
  });

  await check("A partner site not on the allow list is never contacted", "Refused by peer policy, no request made", async () => {
    let fetched = 0;
    const net = structuredClone(network);
    net.tools[0].tools = [...net.tools[0].tools, "https://stranger.example/their_network"];
    let seen = "";
    const rt = createRuntime({ siteOrigin: "https://self-test.invalid", manifest: { ...manifest, allowed_peers: [], peer_policy: { mode: "closed" } }, actions: createSiteActions({ data, store: scratch() }),
      consent: async () => true, fetchJson: async () => { fetched++; return { json: {} }; },
      llm: { describe: () => ({}), i: 0, async chat({ messages }) { if (this.i++ === 0) return call("peer_their_network", { request: "hi" }); seen = messages.at(-1).content; return { content: "done", tool_calls: [] }; } } });
    await rt.run({ network: net, frontMan, request: "x" });
    return { ok: fetched === 0 && /not allowed/.test(seen), detail: seen.replace(/^Error from tool:\s*/, "") };
  });

  await check("If you say no to a partner, nothing is fetched", "Declined, no request made", async () => {
    let fetched = 0;
    const net = structuredClone(network);
    net.tools[0].tools = [...net.tools[0].tools, "https://friend.example/their_network"];
    let seen = "";
    const rt = createRuntime({ siteOrigin: "https://self-test.invalid", manifest: { ...manifest, allowed_peers: ["https://friend.example"] }, actions: createSiteActions({ data, store: scratch() }),
      consent: async () => false, fetchJson: async () => { fetched++; return { json: {} }; },
      llm: { describe: () => ({}), i: 0, async chat({ messages }) { if (this.i++ === 0) return call("peer_their_network", { request: "hi" }); seen = messages.at(-1).content; return { content: "done", tool_calls: [] }; } } });
    await rt.run({ network: net, frontMan, request: "x" });
    return { ok: fetched === 0 && /declined/.test(seen), detail: seen.replace(/^Error from tool:\s*/, "") };
  });

  await check("Coded (server-side) tools in a network are refused", "Network rejected", async () => {
    const bad = structuredClone(network);
    bad.tools.push({ name: "py_tool", class: "my.module.Tool", function: { description: "x" } });
    const out = await base(script([])).run({ network: bad, frontMan, request: "hi" });
    return { ok: out.status === "error" && /coded tool/.test(out.error), detail: out.error };
  });

  return results;
}
