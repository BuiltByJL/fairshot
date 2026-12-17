import { mountAssistant } from "./runtime/ui.js";
import { createCounselorActions } from "./site-actions.js";
const get = (u) => fetch(u).then((r) => r.json());
const [manifest, network, links] = await Promise.all([get("./agent-manifest.json"), get("./counselor_desk.network.json"), get("./links.json")]);
const entry = manifest.networks[0];
const student = { state: "NY", grad_year: 2027, gpa: 3.6, major: "engineering", citizenship: "US citizen", lunch: "free_reduced", first_gen: true, household_income: "never shared" };
mountAssistant({
  root: document.getElementById("assistant"),
  title: "Ask the counselor assistant",
  siteOrigin: location.origin,
  manifest, links, network,
  frontMan: entry.front_man,
  networkName: entry.name,
  actions: createCounselorActions({ getStudent: () => ({ grade: 12, interests: ["engineering", "robotics"] }) }),
  getSly: () => student,
  sampleQueries: ["Find scholarships for this student", "Any STEM money for them?"],
  selfUrl: new URL(entry.name, location.href).href,
  placeholder: "Ask about this student's scholarships…",
});
