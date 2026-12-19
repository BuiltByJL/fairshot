import { fetchRules, compare } from "./private-match.js";
import { sourceDates } from "./js/eligibility.js";
import { mountAssistant, bridgeCaller, dialogAsk, describeTrace } from "./runtime/ui.js";
import { createCounselorActions } from "./site-actions.js";
const get = (u) => fetch(u).then((r) => r.json());
const [manifest, network, links] = await Promise.all([get("./agent-manifest.json"), get("./counselor_desk.network.json"), get("./links.json")]);
const entry = manifest.networks[0];
const student = { state: "NY", grad_year: 2027, gpa: 3.6, major: "engineering", citizenship: "US citizen", lunch: "free_reduced", first_gen: true, household_income: "never shared" };
mountAssistant({
  root: document.getElementById("assistant"),
  title: "Ask in chat with five shared fields",
  siteOrigin: location.origin,
  manifest, links, network,
  frontMan: entry.front_man,
  networkName: entry.name,
  actions: createCounselorActions({ getStudent: () => ({ grade: 12, interests: ["engineering", "robotics"] }) }),
  getSly: () => student,
  intro: Object.assign(document.createElement("p"), {
    className: "hint",
    textContent: "Choose ‘Find scholarships’ to see which five fields FairShot can read. You can allow or decline, then open the trace below to see what happened.",
  }),
  sampleQueries: ["Find scholarships for this student", "Any STEM money for them?"],
  selfUrl: new URL(entry.name, location.href).href,
  placeholder: "Ask about this student's scholarships…",
});

const byId = id => document.getElementById(id);
const element = (tag, textContent) => Object.assign(document.createElement(tag), { textContent });
const fields = new Map();
for (const [key, label] of Object.entries({
  state: "State", grad_year: "Class", gpa: "GPA", major: "Major",
  citizenship: "Citizenship", lunch: "Lunch status", first_gen: "First-gen",
})) {
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: true });
  const value = key === "lunch" ? "free/reduced" : key === "first_gen" ? "yes" : student[key];
  const row = element("label", label + " · " + value);
  row.className = "check";
  row.prepend(box);
  byId("local-fields").append(row);
  fields.set(key, box);
}

function award(s, needsLunch) {
  const card = element("li", "");
  card.className = "match";
  const link = element("a", s.name);
  link.href = s.url;
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  card.append(link, element("strong", s.deadline ? "Due " + s.deadline : "Deadline unposted"));
  if (needsLunch) card.append(element("strong", "Needs the local lunch check"));
  for (const note of [s.deadline_note, s.why, s.gate, s.also_check, s.missing?.join(", ")]) {
    if (note) card.append(element("span", note));
  }
  return card;
}

const quantity = (n, word, plural = word + "s") => n + " " + (n === 1 ? word : plural);

function showRules(list) {
  const minimize = byId("minimize");
  function render() {
    const keys = [...fields.keys()].filter(k => fields.get(k).checked);
    const profile = Object.fromEntries(keys.map(k => [k, student[k]]));
    const r = compare(list, profile);
    byId("local-count").textContent = [
      quantity(keys.length, "detail") + " used here", quantity(r.eligible.length, "possible match", "possible matches"),
      r.check_first.length + " to check manually", r.maybe.length + " missing information",
    ].join(" · ");
    const impact = r.lunchImpact;
    const changed = new Set(impact ? [...impact.matches, ...impact.manual] : []);
    byId("impact").textContent = !impact ? "Lunch status is off. Awards that need it may be missing information." :
      !changed.size ? "Lunch status changes no results with these details." :
      "Using lunch status here moves " + quantity(changed.size, "award") + " out of missing information. " +
      quantity(impact.matches.length, "extra possible match", "extra possible matches") +
      " · " + impact.manual.length + " still need a manual check.";
    minimize.textContent = r.minimum.length === keys.length ? "Already using the fewest details for these matches" :
      r.eligible.length ? "Keep these matches with just " + quantity(r.minimum.length, "detail") : "Clear all details";
    minimize.disabled = r.minimum.length === keys.length;
    minimize.onclick = () => {
      fields.forEach((box, key) => { box.checked = r.minimum.includes(key); });
      render();
    };
    const results = byId("local-results");
    results.replaceChildren();
    for (const [title, group] of [["Possible matches", r.eligible], ["Check these conditions first", r.check_first], ["Missing details", r.maybe]]) {
      if (!group.length) continue;
      const cards = element("ol", "");
      cards.className = "matches";
      cards.append(...group.map(s => award(s, changed.has(s.id))));
      const section = element("details", "");
      section.open = group === r.eligible;
      section.append(element("summary", title + " (" + group.length + ")"), cards);
      results.append(section);
    }
  }
  byId("local-fields").onchange = render;
  render();
}

const load = byId("private-load");
const bridge = bridgeCaller();
load.onclick = async () => {
  const status = byId("private-status");
  const trace = byId("private-trace");
  trace.replaceChildren();
  load.disabled = true;
  status.textContent = "Waiting for permission…";
  try {
    const scholarships = await fetchRules({
      siteOrigin: location.origin, network, manifest, links, bridgeCall: bridge,
      onTrace: event => trace.append(element("li", describeTrace(event))),
      consent: async ({ origin }) => {
        const yes = await dialogAsk({
          title: "Get public scholarship rules?", yes: "Allow once", no: "Don't allow",
          lines: [["Site", origin], ["Request", "Load the network and read its public rules. No profile fields or chat. The site can see normal connection details such as your IP address."]],
        });
        if (yes) status.textContent = "Getting public rules…";
        return yes;
      },
    });
    showRules(scholarships);
    status.textContent = "0 profile fields sent · " + scholarships.length + " records received · Sources checked " + sourceDates({ scholarships });
    byId("private-panel").hidden = false;
    load.hidden = true;
  } catch (err) {
    status.textContent = err.message;
    load.disabled = false;
  }
};
