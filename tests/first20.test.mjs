import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./helpers.mjs";
import { checkAll } from "../site/js/eligibility.js";

const records = readJson("site/data/scholarships.json").scholarships;
const find = n => records.find(s => s.id === "FS-" + String(n).padStart(2, "0"));
const senior = { grad_year: 2027, citizenship: "US citizen", lunch: "free_reduced", gpa: 4, state: "CO", major: "engineering" };

// Check the rule a student actually sees, including when other_gate takes precedence.
for (const [n, rule, extra = {}] of [
  [1, /retire/i, { citizenship: "other", grad_year: 2026 }],
  [2, /95,000/],
  [3, /Pell/], // home state is not school location
  [4, /DACA/, { citizenship: "other" }],
  [5, /bachelor/i, { citizenship: "other" }],
  [6, /12 semester/],
  [7, /abroad/],
  [8, /weighted/, { gpa: 3.2 }],
  [9, /25%/, { grad_year: 2026 }],
  [10, /continuous/i, { citizenship: "other" }],
  [11, /data science/i, { citizenship: "other", major: "math" }],
  [12, /10,000/],
  [13, /release/, { gpa: 2.4 }],
  [14, /past recipient/, { grad_year: 2025 }],
  [15, /16.*26/],
  [16, /fall.*240|240.*fall/i],
  [18, /winter 2026/i, { grad_year: 2026 }],
  [19, /chemical engineering/i],
  [20, /disclose/i, { citizenship: "other" }],
]) {
  test("manual eligibility check for " + find(n).id, () => {
    // Isolate eligibility from the application window, including archived rounds.
    const s = { ...find(n), status: undefined, opens_on: undefined };
    const result = checkAll([s], { ...senior, ...extra }, "", "2026-01-01");
    assert.match(result.check_first[0]?.gate || "", rule);
    assert.equal(result.eligible.length, 0);
  });
}

for (const [n, utc] of [[1, "2026-09-30T21:00Z"], [6, "2026-11-13T07:59Z"],
  [10, "2027-03-01T07:59Z"], [11, "2027-01-05T21:00Z"], [13, "2026-12-22T21:00Z"]]) {
  test("official cutoff for " + find(n).id, () => {
    const s = { ...find(n), status: undefined };
    const end = Date.parse(utc);
    assert.equal(Date.parse(s.closes_at), end);
    assert.equal(s.deadline, s.closes_at.slice(0, 10));
    assert.equal(checkAll([s], senior, "", new Date(end - 1)).closed, 0);
    assert.equal(checkAll([s], senior, "", new Date(end + 1)).closed, 1);
  });
}

test("JRF four-year maximum", () => assert.match(find(9).amount || "", /35,000/));
test("Live Más award levels", () => assert.match(find(15).amount || "", /5,000.*10,000.*25,000/));
test("Gates deducts the Student Aid Index", () => assert.match(find(8).amount, /Student Aid Index/));
test("Catalyst uses the program-specific enrollment year", () => assert.match(find(19).rules_text, /2027-28/));
test("Burger King distinguishes general amounts from the top prize", () => {
  assert.match(find(14).amount, /1,000 or \$5,000.*60,000/);
});
