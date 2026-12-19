import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./helpers.mjs";
import { checkAll } from "../site/js/eligibility.js";

// The live data must be real, checked and traceable: an official https link and the
// date it was read, no sample records, and no invented dates or amounts.
const data = readJson("site/data/scholarships.json");
const CRITERIA = new Set(["grad_years", "citizenship", "min_gpa", "need_based", "first_gen", "majors", "states"]);
const CITIZEN = new Set(["US citizen", "permanent resident", "other"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

test("live scholarship data is real and traceable", () => {
  assert.match(data.checked_on, DATE);
  assert.ok(data.scholarships.length >= 12, "at least 12 records");
  const ids = new Set();
  for (const s of data.scholarships) {
    const who = s.id + " " + s.name;
    assert.match(s.id, /^FS-\d{2}$/, who);
    assert.ok(!ids.has(s.id), "duplicate " + who); ids.add(s.id);
    assert.ok(!s.sample, "no sample records: " + who);
    assert.match(s.url, /^https:\/\//, "official https link: " + who);
    assert.match(s.checked_on, DATE, "date checked: " + who);
    assert.ok(s.deadline === null || DATE.test(s.deadline), "deadline is a date or null: " + who);
    if (s.deadline === null) assert.ok(s.deadline_note, "a null deadline says why: " + who);
    if (s.amount === null) assert.ok(s.amount_note, "a null amount says why: " + who);
    assert.ok(typeof s.rules_text === "string" && s.rules_text.length > 20, "plain rules summary: " + who);
    for (const k of Object.keys(s.criteria || {})) assert.ok(CRITERIA.has(k), `unknown rule ${k}: ${who}`);
    for (const c of s.criteria?.citizenship || []) assert.ok(CITIZEN.has(c), `bad citizenship ${c}: ${who}`);
    assert.ok(Array.isArray(s.tags) && s.tags.length, "tags: " + who);
  }
});

test("past deadlines are reported as closed, never as eligible", () => {
  const r = checkAll(data.scholarships, { grad_year: 2027, citizenship: "US citizen", gpa: 4, lunch: "free_reduced", first_gen: true, state: "NY", major: "engineering" }, "", "2026-12-17");
  const past = data.scholarships.filter((s) => (s.deadline && s.deadline < "2026-12-17") || s.status === "closed").length;
  assert.equal(r.closed, past);
  assert.ok(r.eligible.every((s) => !s.deadline || s.deadline >= "2026-12-17"));
});

test("live data: family, tribal and heritage limits are never shown as confirmed matches", () => {
  const sample = { state: "NY", grad_year: 2027, gpa: 3.6, major: "computer science", citizenship: "US citizen", lunch: "free_reduced", first_gen: true };
  const r = checkAll(data.scholarships, sample, "", "2026-12-17");
  const gated = data.scholarships.filter((s) => s.gate).map((s) => s.id);
  assert.ok(gated.length >= 5);
  for (const s of r.eligible) assert.ok(!gated.includes(s.id), s.id + " is gated but shown as eligible");
  for (const s of r.eligible) assert.ok(Object.keys(data.scholarships.find((x) => x.id === s.id).criteria).length > 0, s.id + " has no checkable rule");
});

test("every major a scholarship requires can be picked in the profile form", async () => {
  const { readFileSync } = await import("node:fs");
  const { root } = await import("./helpers.mjs");
  const html = readFileSync(root + "site/index.html", "utf8");
  const options = new Set([...html.match(/<select name="major">([\s\S]*?)<\/select>/)[1].matchAll(/<option>([^<]+)<\/option>/g)].map((m) => m[1]));
  for (const s of data.scholarships) for (const m of s.criteria?.majors || []) assert.ok(options.has(m), `${s.id} needs major "${m}" but the form cannot pick it`);
});

const senior = { state: "NY", grad_year: 2027, gpa: 3.6, major: "computer science", citizenship: "US citizen", lunch: "free_reduced", first_gen: true };

test("judging week: surface age, nuclear interest and military restrictions before claiming a match", () => {
  const r = checkAll(data.scholarships, senior, "", "2027-01-18");
  for (const [id, requirement] of [["FS-20", /under 21/i], ["FS-30", /nuclear/i], ["FS-26", /Marine/], ["FS-16", /240/]]) {
    assert.match(r.check_first.find(s => s.id === id)?.gate || "", requirement, id);
  }
});

test("spring additions have source rows and a real open window during judging", async () => {
  const { readFile } = await import("node:fs/promises");
  const log = await readFile(new URL("../site/data/SOURCES-LOG.md", import.meta.url), "utf8");
  const additions = data.scholarships.filter(s => s.id >= "FS-31" && s.id <= "FS-40");
  assert.equal(additions.length, 10);
  for (const s of additions) {
    const row = log.split("\n").find(line => line.startsWith("| " + s.id + " |"));
    assert.ok(row?.includes(s.url) && /"[^"]+"/.test(row), s.id);
    assert.equal(s.checked_on, "2026-12-19");
    assert.ok(s.deadline > "2027-01-18" && s.deadline <= "2027-05-31");
    const r = checkAll([s], { ...senior, gpa: 4, major: "business" }, "", "2027-01-18");
    assert.equal(r.eligible.length + r.check_first.length, 1, s.id);
    assert.equal(r.eligible.length, s.id === "FS-31" ? 1 : 0, s.id);
    if (s.closes_at) {
      const end = Date.parse(s.closes_at);
      assert.equal(checkAll([s], senior, "", new Date(end - 1)).closed, 0);
      assert.equal(checkAll([s], senior, "", new Date(end + 1)).closed, 1);
    }
  }
});

test("the assistant reports the range of source dates when records differ", async () => {
  const { createSiteActions } = await import("../site/site-actions.js");
  const { summarize } = await import("../runtime/demo-model.js");
  const actions = createSiteActions({ data, store: { plan: [] }, today: () => "2027-01-18" });
  const result = await actions.check_eligibility.handler({}, { sly: senior });
  assert.match(summarize(JSON.stringify({ result })), /2026-12-17 to 2026-12-19/);
});
