import { createRuntime } from "./runtime/engine.js";
import { checkAll } from "./js/eligibility.js";

// A fresh, deterministic two-hop run. No chat history, student object, provider
// or remembered permissions. The browser keeps the catalog out of chat too.
export async function fetchRules({ siteOrigin, network, manifest, links, consent, fetchJson, bridgeCall, onTrace }) {
  const entry = manifest.networks[0];
  const origin = new URL(links.networks[entry.name].fairshot).origin;
  const request = "Get public scholarship rules for local matching";
  let rules, declined = false;
  const runtime = createRuntime({
    siteOrigin, manifest, links, fetchJson, onTrace,
    limits: { maxRemoteCalls: 1, maxMcpCalls: 0, maxDepth: 1 },
    consent: async info => {
      if (info.origin !== origin || info.fields.length || !info.purpose.startsWith("use its scholarship agents")) return false;
      const allowed = await consent(info);
      declined = !allowed;
      return allowed;
    },
    llm: {
      describe: () => ({ model: "Public rules", router: "built-in script" }),
      async chat({ agent, messages, tools }) {
        if (messages.at(-1).role === "tool") return { content: "", tool_calls: [] };
        const caller = agent === entry.front_man;
        const name = caller ? "peer_fairshot" : "website_get_public_rules";
        if (!tools.some(t => t.function.name === name)) throw new Error("Missing public rules tool");
        return { content: "", tool_calls: [{ name, id: name, arguments: caller ? { request } : {} }] };
      },
    },
    bridgeCall: async msg => {
      if (msg.origin !== origin || msg.action !== "get_public_rules" ||
          Object.keys(msg.args).length || Object.keys(msg.sly).length) throw new Error("Unexpected partner request");
      const data = await bridgeCall(msg);
      if (data?.version !== 1 || !validRules(data.scholarships)) throw new Error("Invalid public rules");
      rules = data.scholarships;
      return { count: rules.length };
    },
  });
  const out = await runtime.run({ network, networkName: entry.name, frontMan: entry.front_man, request });
  if (declined) throw new Error("Contact declined. No rules requested.");
  if (out.status !== "ok" || !rules) throw new Error("Could not load FairShot rules. Try again later.");
  return rules;
}

const text = value => typeof value === "string" && value.trim().length > 0;
const date = value => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

function validCriterion([key, value]) {
  if (key === "min_gpa") return Number.isFinite(value) && value > 0 && value <= 4;
  if (key === "need_based" || key === "first_gen") return typeof value === "boolean";
  if (!Array.isArray(value) || !value.length) return false;
  if (key === "grad_years") return value.every(Number.isInteger);
  return ["citizenship", "majors", "states"].includes(key) && value.every(text);
}

function validRules(list) {
  const ids = new Set();
  if (!Array.isArray(list) || !list.length || list.length > 500) return false;
  return list.every(s => {
    if (!s || !text(s.id) || !/^FS-\d+$/.test(s.id) || ids.has(s.id)) return false;
    ids.add(s.id);
    return text(s.name) && text(s.url) && URL.canParse(s.url) && new URL(s.url).protocol === "https:" &&
      date(s.checked_on) && (s.deadline === null || date(s.deadline)) &&
      (s.opens_on === undefined || date(s.opens_on)) &&
      (s.closes_at === undefined || (text(s.closes_at) && Number.isFinite(Date.parse(s.closes_at)))) &&
      [undefined, "closed", "not_yet_open"].includes(s.status) &&
      [s.gate, s.other_gate, s.also_check, s.deadline_note].every(v => v === undefined || text(v)) &&
      (s.gpa_exclusive === undefined || typeof s.gpa_exclusive === "boolean") &&
      s.criteria && typeof s.criteria === "object" && !Array.isArray(s.criteria) &&
      Object.entries(s.criteria).every(validCriterion);
  });
}

// Try at most 128 subsets of the seven form fields, at one fixed instant.
// A tie keeps the first subset. Manual checks and unknowns can change.
export function compare(list, profile, today = new Date()) {
  const fields = ["grad_year", "citizenship", "state", "major", "gpa", "first_gen", "lunch"]
    .filter(k => profile[k] != null && profile[k] !== "");
  const result = checkAll(list, profile, "", today);
  let minimum = fields;
  for (let mask = 0; mask < 2 ** fields.length; mask++) {
    const keys = fields.filter((_, i) => mask & (1 << i));
    if (keys.length >= minimum.length) continue;
    const subset = Object.fromEntries(keys.map(k => [k, profile[k]]));
    const { eligible } = checkAll(list, subset, "", today);
    if (eligible.length === result.eligible.length && eligible.every((s, i) => s.id === result.eligible[i].id)) minimum = keys;
  }
  let lunchImpact = null;
  if (fields.includes("lunch")) {
    const without = checkAll(list, { ...profile, lunch: undefined }, "", today);
    const unknown = new Set(without.maybe.map(s => s.id));
    const added = group => group.map(s => s.id).filter(id => unknown.has(id));
    lunchImpact = { matches: added(result.eligible), manual: added(result.check_first) };
  }
  return { ...result, minimum, lunchImpact };
}
