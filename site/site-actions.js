// FairShot's registered site actions: name, purpose, JSON Schema, effect, handler.
// The runtime validates arguments and asks the visitor before any write.
import { checkAll, toICS, byDeadline, amountText, sourceDates } from "./js/eligibility.js";

// Preserve the public helper for calendar dates without a posted time.
export { localToday } from "./js/eligibility.js";

export function createSiteActions({ data, store, download = () => {}, today = () => new Date() }) {
  const list = data.scholarships;
  const byId = new Map(list.map((s) => [s.id, s]));
  return {
    get_public_rules: {
      description: "Read the public scholarship catalog for local matching. Takes no student data.",
      effect: "read",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => ({ version: 1, scholarships: list }),
    },
    check_eligibility: {
      description: "Check which open scholarships the student qualifies for, using their private profile on this page. Returns eligible (with official link), maybe (with missing profile fields), ruled-out and closed counts. Optional keywords narrow the topic (stem, engineering, computer, nursing, business, art, community, service, leadership, first-generation, need-based, any-major).",
      effect: "read",
      parameters: { type: "object", properties: { keywords: { type: "string", maxLength: 200 } }, additionalProperties: false },
      handler: async (args, { sly }) => {
        const r = checkAll(list, sly || {}, args.keywords || "", today());
        if (r.maybe.length) r.note = "Some need profile details that were not shared, so they are not confirmed.";
        r.checked_on = sourceDates(data);
        for (const c of r.eligible) if (store.plan.some((p) => p.id === c.id)) c.in_plan = true;
        // On FairShot's own page the agent also lays the results out as cards
        // (the agent acting on the website). A partner's hidden bridge has no page.
        if (store.showMatches) { store.showMatches(r); r.shown_on_page = true; }
        return r;
      },
    },
    search_scholarships: {
      description: "Search scholarships by name, sponsor or topic word, without checking eligibility. Returns code, name, amount, deadline, official link and a plain summary of the rules.",
      effect: "read",
      parameters: { type: "object", properties: { query: { type: "string", maxLength: 200 } }, required: ["query"], additionalProperties: false },
      handler: async ({ query }) => {
        const q = query.toLowerCase();
        // Whole words only: "start" must not match the tag "art".
        const words = q.split(/[^a-z0-9-]+/).filter(Boolean);
        const hit = (s) => s.name.toLowerCase().includes(q) || (s.sponsor || "").toLowerCase().includes(q) || s.id.toLowerCase() === q || s.tags.some((t) => words.includes(t));
        return { results: list.filter(hit).slice(0, 10).map((s) => ({ id: s.id, name: s.name, amount: amountText(s), deadline: s.deadline || null, deadline_note: s.deadline_note || undefined, url: s.url || null, rules: s.rules_text || undefined, also_check: s.also_check || undefined })) };
      },
    },
    get_profile_status: {
      description: "List which profile fields the student has filled in (names only, never the values).",
      effect: "read",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      handler: async (_a, { sly }) => ({ filled: Object.keys(sly || {}).filter((k) => sly[k] !== "" && sly[k] !== undefined) }),
    },
    add_to_plan: {
      preflight: ({ id }) => { const s = byId.get(String(id).toUpperCase()); if (!s) return { ok: false, reason: `No scholarship with code ${id}.` }; if (store.plan.some((p) => p.id === s.id)) return { ok: false, reason: `${s.name} is already in your plan.` }; return { ok: true }; },
      confirmText: ({ id }) => { const s = byId.get(String(id).toUpperCase()); return s ? `Add "${s.name}" (${s.deadline ? "due " + s.deadline : "no deadline posted yet"}) to your plan?` : `Add ${id} to your plan?`; },
      description: "Add one scholarship to the student's deadline plan on this page, by its code (like FS-01). The page asks the student to confirm first.",
      effect: "write",
      parameters: { type: "object", properties: { id: { type: "string", maxLength: 10 } }, required: ["id"], additionalProperties: false },
      handler: async ({ id }) => {
        const s = byId.get(String(id).toUpperCase());
        if (!s) return { ok: false, reason: `No scholarship with code ${id}.` };
        if (!store.plan.some((p) => p.id === s.id)) store.plan.push({ id: s.id, name: s.name, deadline: s.deadline || null, amount: amountText(s), url: s.url || null });
        store.save?.();
        return { ok: true, added: { id: s.id, name: s.name }, count: store.plan.length };
      },
    },
    remove_from_plan: {
      preflight: ({ id }) => (store.plan.some((p) => p.id === String(id).toUpperCase()) ? { ok: true } : { ok: false, reason: `${id} is not in your plan.` }),
      confirmText: ({ id }) => { const s = byId.get(String(id).toUpperCase()); return `Remove "${s ? s.name : id}" from your plan?`; },
      description: "Remove one scholarship from the student's deadline plan, by its code. The page asks the student to confirm first.",
      effect: "write",
      parameters: { type: "object", properties: { id: { type: "string", maxLength: 10 } }, required: ["id"], additionalProperties: false },
      handler: async ({ id }) => {
        const before = store.plan.length;
        store.plan = store.plan.filter((p) => p.id !== String(id).toUpperCase());
        if (store.plan.length === before) return { ok: false, reason: `${id} is not in the plan.` };
        store.save?.();
        return { ok: true, removed: String(id).toUpperCase(), count: store.plan.length };
      },
    },
    get_plan: {
      description: "Read the student's deadline plan.",
      effect: "read",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => ({ plan: [...store.plan].sort(byDeadline) }),
    },
    export_calendar: {
      preflight: () => (!store.plan.length ? { ok: false, reason: "Your plan is empty. Add a scholarship first." } : !store.plan.some((p) => p.deadline) ? { ok: false, reason: "None of your saved scholarships has a posted deadline yet." } : { ok: true }),
      confirmText: () => { const n = store.plan.filter((p) => p.deadline).length; return `Download a calendar file with ${n} deadline reminder${n === 1 ? "" : "s"}?`; },
      description: "Download the plan as a calendar file (.ics) with a reminder 7 days before each deadline. A downloaded file cannot be taken back, so the page always asks first.",
      effect: "irreversible",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      handler: async () => {
        if (!store.plan.length) return { ok: false, reason: "The plan is empty. Add a scholarship first." };
        const dated = store.plan.filter((p) => p.deadline);
        if (!dated.length) return { ok: false, reason: "None of the saved scholarships has a posted deadline yet, so there is nothing to put on a calendar." };
        download("fairshot-plan.ics", toICS(store.plan));
        return { ok: true, file: "fairshot-plan.ics", events: dated.length, skipped: store.plan.length - dated.length };
      },
    },
  };
}
