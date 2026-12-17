import { test } from "node:test";
import assert from "node:assert/strict";
import { checkOne, checkAll, toICS } from "../site/js/eligibility.js";
import { readJson } from "./helpers.mjs";

const list = readJson("tests/fixtures/scholarships.fixture.json").scholarships;
const full = { state: "NY", grad_year: 2027, gpa: 3.6, lunch: "free_reduced", first_gen: true, citizenship: "US citizen", major: "engineering" };

test("full profile: exact eligible list, sorted by deadline", () => {
  const r = checkAll(list, full, "", "2026-12-17");
  assert.deepEqual(r.eligible.map((s) => s.id), ["S-102", "S-106", "S-101", "S-103"]);
  assert.equal(r.maybe.length, 0);
  assert.equal(r.ruled_out, 4);
});

test("missing fields give maybe, never a guess", () => {
  const r = checkOne(list.find((s) => s.id === "S-101"), { state: "NY", grad_year: 2027 });
  assert.equal(r.status, "maybe");
  assert.deepEqual(r.missing.sort(), ["citizenship", "first-generation status", "free or reduced lunch status"]);
});

test("a failed rule rules it out", () => {
  assert.equal(checkOne(list.find((s) => s.id === "S-107"), full).status, "no");
});

test("keywords narrow the pool", () => {
  assert.deepEqual(checkAll(list, full, "stem", "2026-12-17").eligible.map((s) => s.id), ["S-102"]);
});

test("calendar file has one event and a 7-day reminder per pick", () => {
  const ics = toICS([{ id: "S-101", name: "A, B", deadline: "2027-02-01" }], new Date("2026-12-15T00:00:00Z"));
  assert.match(ics, /DTSTART;VALUE=DATE:20270201/);
  assert.match(ics, /TRIGGER:-P7D/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
});
