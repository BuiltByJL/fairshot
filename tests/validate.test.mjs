import { test } from "node:test";
import assert from "node:assert/strict";
import { validateNetwork, filterSly } from "../runtime/validate.js";
import { checkSchema } from "../runtime/schema.js";
import { readJson } from "./helpers.mjs";

const fair = readJson("site/fairshot.network.json");

test("published FairShot and Counselor networks validate", () => {
  assert.deepEqual(validateNetwork(fair, "fairshot_desk").errors, []);
  assert.deepEqual(validateNetwork(readJson("peer/counselor_desk.network.json"), "counselor_assistant").errors, []);
});

test("rejects malformed, duplicate, missing refs, bad front agent, coded tools", () => {
  assert.equal(validateNetwork(null, "x").ok, false);
  assert.equal(validateNetwork({ tools: [] }, "x").ok, false);
  const dup = structuredClone(fair); dup.tools.push({ name: "eligibility_checker", toolbox: "x" });
  assert.match(validateNetwork(dup, "fairshot_desk").errors.join(), /duplicate/);
  const missing = structuredClone(fair); missing.tools[0].tools.push("ghost_agent");
  assert.match(validateNetwork(missing, "fairshot_desk").errors.join(), /missing agent or tool "ghost_agent"/);
  assert.match(validateNetwork(fair, "nobody").errors.join(), /front agent "nobody"/);
  assert.match(validateNetwork(fair, "website_get_plan").errors.join(), /is not an agent/);
  const coded = structuredClone(fair); coded.tools.push({ name: "py", class: "my.Tool", function: { description: "x" } });
  assert.match(validateNetwork(coded, "fairshot_desk").errors.join(), /coded tool/);
});

test("private context is deny-by-default; list and dict rules", () => {
  const sly = { state: "NY", lunch: "free_reduced", gpa: 3.6 };
  assert.deepEqual(filterSly(sly, undefined), {});
  assert.deepEqual(filterSly(sly, ["state", "gpa", "nope"]), { state: "NY", gpa: 3.6 });
  assert.deepEqual(filterSly(sly, { state: true, lunch: false, gpa: "grade_point" }), { state: "NY", grade_point: 3.6 });
});

test("schema checker catches bad tool arguments", () => {
  const s = { type: "object", properties: { id: { type: "string", maxLength: 3 } }, required: ["id"], additionalProperties: false };
  assert.deepEqual(checkSchema(s, { id: "abc" }), []);
  assert.equal(checkSchema(s, {}).length, 1);
  assert.equal(checkSchema(s, { id: "abcd", x: 1 }).length, 2);
  assert.equal(checkSchema(s, "str").length, 1);
});
