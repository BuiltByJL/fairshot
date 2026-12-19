import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "../tools/build.mjs";
import { createSiteActions } from "../site/site-actions.js";
import { readJson } from "./helpers.mjs";

const data = readJson("site/data/scholarships.json");
// Frozen earlier copy of the rules, so matching logic is tested apart from data updates.
const frozen = readJson("tests/fixtures/rules-before-recheck.json");
const actions = createSiteActions({ data, store: { plan: [] } });
const out = await mkdtemp(join(tmpdir(), "fairshot-private-"));
await build({ fairshot: "https://fair.example/a/", counselor: "https://desk.example/b/", out });
const load = () => import(pathToFileURL(join(out, "counselor/private-match.js")));
const requests = [];
const options = {
  siteOrigin: "http://localhost:8091",
  network: readJson("peer/counselor_desk.network.json"),
  manifest: readJson("peer/agent-manifest.json"), links: readJson("peer/links.json"),
  consent: async ({ fields }) => { assert.deepEqual(fields, []); requests.push("allowed"); return true; },
  fetchJson: async url => {
    requests.push(url);
    return { json: readJson("site/" + new URL(url).pathname.slice(1)), finalUrl: url };
  },
  bridgeCall: async msg => {
    requests.push(msg);
    return actions[msg.action].handler(msg.args, { sly: msg.sly });
  }
};

test("FairShot publishes a parameter-free public rules read", async () => {
  assert.ok(readJson("site/agent-manifest.json").actions.shared_reads.includes("get_public_rules"));
  assert.equal(actions.get_public_rules.effect, "read");
  assert.deepEqual(await actions.get_public_rules.handler({}, { sly: { hidden: true } }), { version: 1, scholarships: data.scholarships });
});

test("private route asks first, sends no fields or arguments and gets real rules", async () => {
  const { fetchRules } = await load();
  const rules = await fetchRules(options);
  const call = requests.at(-1);
  assert.ok(call.signal instanceof AbortSignal, "the call can be stopped");
  delete call.signal; // the only extra key allowed; everything sent is compared below
  assert.deepEqual(requests, ["allowed", "http://localhost:8090/agent-manifest.json", "http://localhost:8090/fairshot.network.json",
    { origin: "http://localhost:8090", bridgeUrl: "http://localhost:8090/bridge.html", action: "get_public_rules", args: {}, sly: {} }]);
  assert.deepEqual(rules, data.scholarships);
});

test("decline makes zero requests, invalid or missing rules never produce a shortlist", async () => {
  const { fetchRules } = await load();
  requests.length = 0;
  await assert.rejects(fetchRules({ ...options, consent: async () => false }), /declined/i);
  assert.equal(requests.length, 0);
  for (const bad of [null, { version: 2, scholarships: data.scholarships }, { version: 1, scholarships: [] },
    { version: 1, scholarships: [{ ...data.scholarships[0], criteria: { unknown: true } }] }]) {
    await assert.rejects(fetchRules({ ...options, bridgeCall: async () => bad }));
  }
});

test("smallest inputs preserve exact award IDs, never promote manual checks", async () => {
  const { compare } = await load();
  const student = { grad_year: 2027, citizenship: "US citizen", gpa: 3.6, state: "NY", major: "engineering", lunch: "free_reduced", first_gen: true };
  for (const [date, ids, count, gates] of [["2027-01-11", ["FS-09", "FS-05", "FS-31"], 3, 17], ["2027-01-18", ["FS-31"], 1, 17]]) {
    const r = compare(frozen.scholarships, student, date);
    assert.deepEqual(r.eligible.map(s => s.id), ids);
    assert.equal(r.check_first.length, gates);
    assert.equal(r.minimum.length, count);
    const subset = Object.fromEntries(r.minimum.map(k => [k, student[k]]));
    assert.deepEqual(compare(frozen.scholarships, subset, date).eligible.map(s => s.id), ids);
    for (const key of r.minimum) assert.ok(compare(frozen.scholarships, { ...subset, [key]: undefined }, date).eligible.length < ids.length);
  }
  assert.deepEqual(compare(frozen.scholarships, {}, "2027-01-11").minimum, []);
  delete student.lunch;
  delete student.first_gen;
  assert.equal(compare(frozen.scholarships, student, "2027-01-11").maybe.length, 4);
});

test("malformed field rules, gates and dates cannot silently change screening", async () => {
  const { fetchRules } = await load();
  for (const change of [{ criteria: { grad_years: "2027" } }, { gate: false }, { opens_on: "soon" },
    { criteria: { min_gpa: "3" } }, { url: "http://example.org" }, { deadline: "2027-02-30" }]) {
    const record = { ...data.scholarships[0], ...change };
    await assert.rejects(fetchRules({ ...options, bridgeCall: async () => ({ version: 1, scholarships: [record] }) }));
  }
});

test("impact of using lunch locally distinguishes extra matches from manual checks", async () => {
  const { compare } = await load();
  const sample = { grad_year: 2027, state: "NY", major: "engineering", citizenship: "US citizen", gpa: 3.6, lunch: "free_reduced" };
  const now = compare(frozen.scholarships, sample, "2027-01-11");
  assert.deepEqual(now.lunchImpact, { matches: ["FS-09", "FS-05"], manual: ["FS-26", "FS-29"] });
  const later = compare(frozen.scholarships, sample, "2027-01-18");
  assert.deepEqual(later.lunchImpact, { matches: [], manual: ["FS-26", "FS-16", "FS-29"] });
  delete sample.lunch;
  assert.equal(compare(frozen.scholarships, sample, "2027-01-11").lunchImpact, null);
});

test("today's checked rules: the sample student has one clear match and the rest say check first", async () => {
  const { compare } = await load();
  const sample = { grad_year: 2027, state: "NY", major: "engineering", citizenship: "US citizen", gpa: 3.6, lunch: "free_reduced", first_gen: true };
  const now = compare(data.scholarships, sample, "2027-01-11");
  assert.deepEqual(now.eligible.map(s => s.id), ["FS-31"]);
  assert.equal(now.check_first.length, 21);
  for (const s of now.check_first) assert.ok(s.gate || s.other_gate, s.id + " says what to check");
});
