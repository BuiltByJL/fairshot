// Exact eligibility rules, run by the site's own code (not by the AI).
// profile = private context (sly_data). Missing fields give "maybe", never a guess.
const LABELS = {
  first_gen: "first-generation status",
  lunch: "free or reduced lunch status",
  grad_year: "graduation year",
  citizenship: "citizenship",
  gpa: "GPA",
  major: "intended major",
  state: "home state",
};

// Reasons never repeat the student's raw values (no GPA number, state, major or
// year): they name the rule that was met, so tool results can go to the model.
export function checkOne(s, p = {}) {
  const c = s.criteria || {};
  const why = [];
  const fail = [];
  const missing = [];
  const need = (field, test, okText, failText) => {
    if (p[field] === undefined || p[field] === null || p[field] === "") { missing.push(LABELS[field]); return; }
    if (test(p[field])) why.push(okText); else fail.push(failText);
  };
  if (c.first_gen) need("first_gen", (v) => v === true, "first-generation rule met", "for first-generation students");
  if (c.need_based) {
    // Free or reduced lunch is one proof of need. "No" is not proof of no need, so it
    // becomes "check the income rules", never a silent rule-out.
    if (p.lunch === "no") missing.push("financial need (check the income rules on the official page)");
    else need("lunch", (v) => v === "free_reduced", "financial-need rule met", "need-based");
  }
  if (c.grad_years) need("grad_year", (v) => c.grad_years.includes(Number(v)), "class-year rule met", `class of ${c.grad_years.join("/")} only`);
  const otherGate = p.citizenship === "other" && s.other_gate;
  if (c.citizenship && !otherGate) need("citizenship", (v) => c.citizenship.includes(v), "citizenship rule met", `needs ${c.citizenship.join(" or ")}`);
  if (c.min_gpa && p.gpa != null && (!Number.isFinite(Number(p.gpa)) || Number(p.gpa) < 0 || Number(p.gpa) > 4)) missing.push("valid GPA from 0 to 4");
  else if (c.min_gpa && s.gpa_exclusive) need("gpa", v => Number(v) > c.min_gpa, `GPA above ${c.min_gpa}`, `GPA above ${c.min_gpa} required`);
  else if (c.min_gpa) need("gpa", (v) => Number(v) >= c.min_gpa, `GPA minimum (${c.min_gpa}) met`, `GPA ${c.min_gpa}+ required`);
  if (c.majors) need("major", (v) => c.majors.includes(String(v).toLowerCase()), "major rule met", `for ${c.majors.join(", ")} majors`);
  if (c.states) need("state", (v) => c.states.includes(String(v).toUpperCase()), "state rule met", `only ${c.states.join(", ")}`);
  const status = fail.length ? "no" : missing.length ? "maybe" : "eligible";
  return { status, why, fail, missing, ...(otherGate ? { otherGate } : {}) };
}

export function sourceDates(data) {
  const dates = [...new Set(data.scholarships.map(s => s.checked_on).filter(Boolean))].sort();
  return dates.length > 1 ? dates[0] + " to " + dates.at(-1) : dates[0] || data.checked_on || null;
}

export function localToday(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function checkAll(list, profile, keywords = "", today = new Date()) {
  // Explicit YYYY-MM-DD inputs are day-only snapshots. Live checks use the instant.
  const instant = today instanceof Date ? today.getTime() : null;
  if (instant !== null) today = localToday(today);
  const words = String(keywords).toLowerCase().split(/\s+/).filter(Boolean);
  const pool = words.length ? list.filter((s) => words.some((w) => s.tags.includes(w) || s.name.toLowerCase().includes(w))) : list;
  const eligible = [];
  const maybe = [];
  let ruledOut = 0;
  let closed = 0;
  const later = [];
  const checkFirst = [];
  for (const s of pool) {
    // Past this year's deadline, or the official page says it is closed.
    const expired = s.closes_at && instant !== null ? instant > Date.parse(s.closes_at) : s.deadline && s.deadline < today;
    if (expired || s.status === "closed") { closed++; continue; }
    // The official page has not opened this year's round or posted a date yet.
    if (s.opens_on ? today < s.opens_on : s.status === "not_yet_open") { later.push({ id: s.id, name: s.name, url: s.url || null, note: s.deadline_note || "Not open yet." }); continue; }
    const r = checkOne(s, profile);
    const card = { id: s.id, name: s.name, amount: amountText(s), deadline: s.deadline || null, url: s.url || null, sample: !!s.sample, ...(s.closes_at ? { deadline_note: s.deadline_note } : {}) };
    const gate = r.otherGate || s.gate;
    const noRules = !Object.keys(s.criteria || {}).length;
    // A hard rule FairShot cannot check (union family, tribal enrollment, heritage...)
    // or no checkable rules at all: never call it a match, ask the student to check first.
    if (r.status === "eligible" && (gate || noRules)) checkFirst.push({ ...card, ...(s.also_check ? { also_check: s.also_check } : {}), gate: gate || "FairShot has no rule it can check for this one. Read the official rules.", ...(r.why.length ? { why: cap(r.why.join(", ")) + "." } : {}) });
    else if (r.status === "eligible") eligible.push({ ...card, why: cap(r.why.join(", ")) + ".", ...(s.also_check ? { also_check: s.also_check } : {}) });
    else if (r.status === "maybe") maybe.push({ ...card, missing: r.missing });
    else ruledOut++;
  }
  eligible.sort(byDeadline);
  maybe.sort(byDeadline);
  checkFirst.sort(byDeadline);
  return { eligible, check_first: checkFirst, maybe, ruled_out: ruledOut, closed, not_open_yet: later, checked: pool.length };
}

// Soonest first; records with no posted date go last.
export function byDeadline(a, b) {
  if (!a.deadline) return b.deadline ? 1 : 0;
  if (!b.deadline) return -1;
  return a.deadline.localeCompare(b.deadline);
}

export function amountText(s) {
  return s.amount || "amount not stated on the official page";
}

function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : "No grade, need, citizenship, state or major rule to check, so read its official rules"; }

export function toICS(plan, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const esc = (t) => String(t).replace(/\\/g, "\\\\").replace(/[,;]/g, (m) => "\\" + m).replace(/\r?\n/g, " ");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FairShot//Scholarship plan//EN"];
  for (const s of plan.filter((x) => x.deadline)) {
    const d = s.deadline.replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:${s.id}-${d}@fairshot.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `SUMMARY:Due: ${esc(s.name)}`);
    if (s.url) lines.push(`URL:${s.url}`, `DESCRIPTION:Official page: ${esc(s.url)}`);
    lines.push("BEGIN:VALARM", "TRIGGER:-P7D", "ACTION:DISPLAY", "DESCRIPTION:Scholarship due in 7 days", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
