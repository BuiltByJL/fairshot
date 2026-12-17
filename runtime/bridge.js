// Bridge page script: lets approved partner origins run this site's SHARED READ
// actions inside a hidden frame. It uses only the private fields the partner sent
// (already filtered by the caller's allow rule), never this site's own stored profile.
// `ready` is a promise of { manifest, actions }; the listener is attached at once so
// no early message is lost while the site's data loads.
import { checkSchema } from "./schema.js";

export function startBridge(ready) {
  let loaded = null;
  const settled = Promise.resolve(ready).then((v) => (loaded = v), (e) => { loaded = { error: e?.message || "bridge failed to load" }; return loaded; });
  window.addEventListener("message", async (e) => {
    const { id, action, args, sly } = e.data || {};
    if (typeof id !== "string" || !id) return;
    await settled;
    if (loaded.error) return; // nothing to answer with; the caller times out cleanly
    const { manifest, actions } = loaded;
    if (!(manifest.actions?.bridge_origins || []).includes(e.origin)) return;
    const reply = (msg) => e.source?.postMessage({ id, ...msg }, e.origin);
    const shared = manifest.actions?.shared_reads || [];
    const act = Object.hasOwn(actions, action) ? actions[action] : null;
    if (!shared.includes(action) || !act || act.effect !== "read") return reply({ ok: false, error: `${action} is not shared` });
    const problems = checkSchema(act.parameters, args || {});
    if (problems.length) return reply({ ok: false, error: `invalid arguments: ${problems.join("; ")}` });
    const safeSly = sly && typeof sly === "object" && !Array.isArray(sly) ? sly : {};
    try { reply({ ok: true, result: await act.handler(args || {}, { sly: safeSly }) }); }
    catch (err) { reply({ ok: false, error: err.message }); }
  });
}
