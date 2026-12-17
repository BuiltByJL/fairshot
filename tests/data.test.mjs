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
