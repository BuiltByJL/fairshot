import { mountAssistant } from "./runtime/ui.js";
import { createSiteActions } from "./site-actions.js";
import { byDeadline, amountText, sourceDates } from "./js/eligibility.js";
import { runSelfTests } from "./js/self-test.js";
import { createRuntime } from "./runtime/engine.js";

const get = (u) => fetch(u).then((r) => r.json());
const [manifest, network, links, data] = await Promise.all([get("./agent-manifest.json"), get("./fairshot.network.json"), get("./links.json"), get("./data/scholarships.json")]);
const entry = manifest.networks[0];

const banner = document.getElementById("sample-banner");
banner.textContent = data.scholarships.some((s) => s.sample)
  ? "Heads up: this build uses SAMPLE scholarships with made-up names, to show how it works."
  : `${data.scholarships.length} scholarships in the catalog. Official pages checked ${sourceDates(data)}. Confirm details before applying.`;
banner.classList.toggle("ok", !data.scholarships.some((s) => s.sample));
const trustedLinks = new Set(data.scholarships.map((s) => s.url).filter(Boolean));

// Private profile = private context (sly_data). Session storage only.
const form = document.getElementById("profile");
// Storage can be blocked or hold junk; the page must still work.
const readStore = (area, k, fallback) => { try { const v = JSON.parse(globalThis[area].getItem(k) || "null"); return v ?? fallback; } catch { return fallback; } };
const writeStore = (area, k, v) => { try { globalThis[area].setItem(k, JSON.stringify(v)); } catch { /* blocked: keep going in memory */ } };
const saved = readStore("sessionStorage", "fairshot.profile", {});
function fill(values) {
  for (const [k, v] of Object.entries(values)) { const f = form.elements[k]; if (f) f.value = k === "first_gen" ? (v === true ? "yes" : v === false ? "no" : "") : v; }
}
fill(saved);
function profile() {
  const p = {};
  for (const f of form.elements) {
    if (!f.name) continue;
    if (f.value === "") continue;
    if (f.name === "first_gen") { p.first_gen = f.value === "yes"; continue; }
    p[f.name] = f.name === "gpa" ? Number(f.value) : f.name === "grad_year" ? Number(f.value) : f.name === "state" ? f.value.toUpperCase() : f.value;
  }
  return p;
}
const FIELDS = [...new Set([...form.elements].map((f) => f.name).filter(Boolean))];
const progress = document.createElement("p");
progress.className = "profile-progress";
const sampleButton = document.getElementById("sample-student");
const firstQuery = Object.assign(document.createElement("button"), { type: "button", className: "chip" });
let sampleActive = saved._sample === true;
function showProgress() {
  const n = Object.keys(profile()).length;
  firstQuery.textContent = n ? entry.sample_queries[0] : "See matches for a sample student";
  sampleButton.hidden = n > 0;
  progress.replaceChildren(`${sampleActive ? "Sample student" : "Private profile"}: ${n} of ${FIELDS.length} filled. `, Object.assign(document.createElement("a"), { href: "#profile-h", textContent: n ? "Edit" : "Fill it in" }));
  progress.classList.toggle("empty", n === 0);
}
form.addEventListener("input", () => {
  sampleActive = false;
  writeStore("sessionStorage", "fairshot.profile", profile());
  showProgress();
  // Old cards were checked against the old profile: clear them so nothing stale shows.
  if (lastMatches) { lastMatches = null; document.getElementById("matches").replaceChildren(); document.getElementById("matches-hint").textContent = "Your profile changed. Ask again to see matches for the new profile."; }
});
form.addEventListener("change", showProgress);
let assistant = null;
let lastMatches = null;
function clearResults() {
  lastMatches = null;
  document.getElementById("matches").replaceChildren();
  document.getElementById("matches-hint").textContent = "Ask the assistant which scholarships you can get. Your matches show up here.";
  assistant?.reset();
}
document.getElementById("clear-profile").addEventListener("click", () => { sampleActive = false; form.reset(); try { sessionStorage.removeItem("fairshot.profile"); } catch { /* blocked */ } showProgress(); clearResults(); });
// A made-up student, so a judge can try the site in one click.
const SAMPLE = { state: "NY", grad_year: 2027, gpa: 3.6, major: "computer science", citizenship: "US citizen", lunch: "free_reduced", first_gen: true };
firstQuery.addEventListener("click", () => {
  if (!Object.keys(profile()).length) {
    fill(SAMPLE);
    sampleActive = true;
    writeStore("sessionStorage", "fairshot.profile", { ...profile(), _sample: true });
    clearResults();
  }
  showProgress();
  assistant.ask(entry.sample_queries[0]);
});
sampleButton.addEventListener("click", () => {
  firstQuery.click();
  firstQuery.scrollIntoView({ block: "center" });
});
showProgress();

const planEl = document.getElementById("plan");
const loadedPlan = readStore("localStorage", "fairshot.plan", []);
// Rebuild saved cards from the catalogue. Never trust cached links or dates.
const catalog = new Map(data.scholarships.map(s => [s.id, s]));
const ids = new Set(Array.isArray(loadedPlan) ? loadedPlan.map(p => p?.id) : []);
const store = { plan: [...ids].map(id => catalog.get(id)).filter(Boolean).map(s => ({
  id: s.id, name: s.name, deadline: s.deadline || null, amount: amountText(s), url: s.url || null
})) };
store.save = () => { writeStore("localStorage", "fairshot.plan", store.plan); renderPlan(); if (lastMatches) store.showMatches(lastMatches); };
document.getElementById("clear-plan").addEventListener("click", () => { store.plan = []; store.save(); });
function renderPlan() {
  planEl.replaceChildren(...[...store.plan].sort(byDeadline).map((s) => {
    const li = document.createElement("li");
    const name = s.url && trustedLinks.has(s.url) ? Object.assign(document.createElement("a"), { href: s.url, target: "_blank", rel: "noopener noreferrer", textContent: s.name }) : s.name;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = `${s.id} · ${s.amount} · ${s.deadline ? "due " + s.deadline : "deadline not posted yet"}`;
    const rm = Object.assign(document.createElement("button"), { type: "button", className: "link", textContent: "Remove", ariaLabel: `Remove ${s.name}` });
    rm.addEventListener("click", () => { store.plan = store.plan.filter((p) => p.id !== s.id); store.save(); });
    li.append(name, document.createElement("br"), meta, " ", rm);
    return li;
  }));
  if (!store.plan.length) { const li = document.createElement("li"); li.className = "empty"; li.textContent = "Nothing saved yet."; planEl.append(li); }
}
renderPlan();

// Matches panel: filled by the check_eligibility site action when an agent runs it.
const matchesEl = document.getElementById("matches");
const matchesHint = document.getElementById("matches-hint");
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
function matchCard(s, { gate = false } = {}) {
  const inPlan = store.plan.some((p) => p.id === s.id);
  const add = make("button", { type: "button", className: "secondary small", textContent: inPlan ? "In your plan" : "Add to plan", disabled: inPlan });
  add.addEventListener("click", () => actions.add_to_plan.handler({ id: s.id })); // the visitor's own click; saving re-draws the cards
  const title = s.url && trustedLinks.has(s.url) ? make("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", textContent: s.name }) : s.name;
  return make("li", { className: "match" + (gate ? " gated" : "") },
    make("div", { className: "match-top" }, make("strong", {}, title), make("span", { className: "badge", textContent: s.id })),
    make("div", { className: "meta", textContent: `${s.amount} · ${s.deadline ? "due " + s.deadline : "deadline not posted yet"}` }),
    ...(s.deadline_note ? [make("div", { className: "meta", textContent: s.deadline_note })] : []),
    ...(gate ? [make("div", { className: "gate", textContent: "Check first: " + s.gate })] : []),
    ...(s.why ? [make("div", { className: "why", textContent: (gate ? "Rules met so far: " : "Why: ") + s.why })] : []),
    ...(s.also_check ? [make("div", { className: "also", textContent: "Also check: " + s.also_check })] : []),
    add);
}

store.showMatches = (r) => {
  lastMatches = r;
  const items = r.eligible.map((s) => matchCard(s));
  if (r.check_first?.length) {
    items.push(make("li", { className: "match-divider", textContent: `Check one thing first (${r.check_first.length})` }));
    items.push(...r.check_first.map((s) => matchCard(s, { gate: true })));
  }
  matchesEl.replaceChildren(...items);
  const extra = [];
  if (r.maybe.length) extra.push(`${r.maybe.length} more need profile details`);
  if (r.not_open_yet?.length) extra.push(`${r.not_open_yet.length} not open yet`);
  if (r.closed) extra.push(`${r.closed} closed for this year`);
  matchesHint.textContent = r.eligible.length ? `${r.eligible.length} you qualify for on every rule FairShot can check, soonest deadline first.${extra.length ? " Also: " + extra.join(", ") + "." : ""}` : `No confirmed matches yet.${extra.length ? " " + extra.join(", ") + "." : ""}`;
};

function download(name, text) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type: "text/calendar" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const actions = createSiteActions({ data, store, download });
assistant = mountAssistant({
  root: document.getElementById("assistant"),
  title: "Ask FairShot",
  siteOrigin: location.origin,
  manifest, links, network,
  frontMan: entry.front_man,
  networkName: entry.name,
  actions,
  getSly: profile,
  firstQuery,
  sampleQueries: entry.sample_queries.slice(1),
  isTrustedLink: (u) => trustedLinks.has(u),
  selfUrl: new URL(entry.name, location.href).href,
  intro: progress,
});

// Safety self-test button.
document.getElementById("run-selftest").addEventListener("click", async (e) => {
  const out = document.getElementById("selftest-results");
  const button = e.currentTarget;
  button.disabled = true;
  out.replaceChildren(make("li", { textContent: "Running…" }));
  const results = await runSelfTests({ createRuntime, network, manifest, data, frontMan: entry.front_man });
  out.replaceChildren(...results.map((r) => make("li", { className: r.ok ? "pass" : "fail" },
    make("strong", { textContent: (r.ok ? "PASS " : "FAIL ") + r.name }), make("br"), make("span", { className: "meta", textContent: r.detail || "" }))));
  button.disabled = false;
});
