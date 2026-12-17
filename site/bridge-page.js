import { startBridge } from "./runtime/bridge.js";
import { createSiteActions } from "./site-actions.js";
const get = (u) => fetch(u).then((r) => r.json());
startBridge(Promise.all([get("./agent-manifest.json"), get("./data/scholarships.json")]).then(([manifest, data]) => ({ manifest, actions: createSiteActions({ data, store: { plan: [] } }) })));
