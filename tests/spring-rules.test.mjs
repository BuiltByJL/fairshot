import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./helpers.mjs";
import { checkAll } from "../site/js/eligibility.js";

const records = readJson("site/data/scholarships.json").scholarships;
const record = n => records.find(s => s.id === "FS-" + n);
const senior = { grad_year: 2027, citizenship: "US citizen", gpa: 4, lunch: "no" };

// These rules must reach the student on the match card, even if the profile
// passes every automatic check. A lunch answer cannot establish actual need.
const checks = [
  [21, /retired/i, /dependent/i, /Guam/, /accredited/, /May 31/],
  [22, /last semester/, /full.time/i, /birth certificate/, /priority/i],
  [23, /April 24/, /three/i, /300 words/],
  [24, /ward/, /charter/i, /Panama/, /great-grandchildren/i],
  [25, /part.time/i, /midnight/, /July 2/, /interview/, /signed statement/],
  [26, /College Navigator/, /grandchild/i, /134,000/, /Fallen/, /August 1/, /married/],
  [27, /official transcript/i, /cost/i, /headshot/i, /Student Aid Index/],
  [29, /resident/i, /at submission/i, /24 credit/, /dependent/i, /transcript/],
  [30, /accredited/, /10[: ]/i, /separate/i],
  [32, /related companies/i, /once/i, /household/i, /permanent/i],
  [33, /related companies/i, /once/i, /household/i, /permanent/i, /140/],
  [34, /non.family/i, /transcript/],
  [35, /economics/i, /organization/i, /signature/i, /photo/i],
  [36, /June 15/, /four consecutive/, /photo/i],
  [37, /Space Force/, /yourself/, /benefits number/, /transfer/],
  [38, /DoD/, /VA/, /signature/, /DD1300/, /transfer/],
  [40, /fall 2027/, /duplicate/i, /1,500/, /4 minutes/, /2 GB/],
];
for (const [n, ...rules] of checks) {
  test("FS-" + n + " shows the manual checks on the match card", () => {
    const date = n === 22 ? "2027-02-02" : "2027-01-10";
    const card = checkAll([record(n)], senior, "", date).check_first[0];
    assert.ok(card);
    for (const rule of rules) assert.match(card.gate + " " + card.also_check, rule);
    assert.equal(record(n).checked_on, "2026-12-19");
  });
}

test("FS-22 still accepts applications after priority review", () => {
  assert.equal(checkAll([record(22)], senior, "", "2027-06-01").check_first.length, 1);
});
test("FS-24 quotes the four-year total and annual installment", () => {
  assert.match(record(24).amount || "", /\$6,000.*\$1,500/);
});
test("FS-30 applies the freshman citizenship rule", () => {
  const check = citizenship => checkAll([record(30)], { ...senior, citizenship }, "", "2027-01-12");
  assert.equal(check("other").ruled_out, 1);
  assert.equal(check("permanent resident").check_first.length, 1);
});
test("FS-34 closes at the January 31 Eastern cutoff", () => {
  const status = time => checkAll([record(34)], senior, "", new Date(time));
  assert.equal(status("2027-02-01T04:58:59Z").check_first.length, 1);
  assert.equal(status("2027-02-01T05:00:00Z").closed, 1);
  assert.equal(record(34).closes_at, "2027-01-31T23:59:00-05:00");
});

for (const n of [32, 33]) {
  test("FS-" + n + " warns about the registration age restriction", () => {
    assert.match(record(n).gate, /under 13/);
  });
}
