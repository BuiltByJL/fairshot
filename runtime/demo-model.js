// Offline demo model: a small rule-based stand-in for an LLM so the site works
// with no API key. It makes real tool calls through the same runtime, so every
// answer still comes from the site's own data. It is labeled "demo mode" in the UI.
// It streams its final text word by word through onDelta, like a real streamed reply.
const CODE = /\b([a-z]{1,4}-\d{2,4})\b/i;

export function demoModel({ delayMs = 12 } = {}) {
  return {
    describe: () => ({ router: "built-in demo (no AI, no network)", model: "fairshot-demo-rules", streaming: true }),
    async chat({ messages, tools, onDelta, signal }) {
      const reply = decide(messages, tools);
      if (onDelta && reply.content && !reply.tool_calls.length) {
        for (const piece of reply.content.match(/\S+\s*|\s+/g) || []) {
          signal?.throwIfAborted();
          onDelta(piece);
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        }
      }
      return reply;
    },
  };
}

function decide(messages, tools) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const sinceUser = messages.slice(messages.lastIndexOf(lastUser) + 1);
  const results = sinceUser.filter((m) => m.role === "tool");
  const text = (lastUser?.content || "").toLowerCase();
  const has = (n) => tools.find((t) => t.function.name === n || t.function.name.endsWith(n));
  const call = (tool, args) => ({ content: "", tool_calls: [{ id: "demo" + Math.random().toString(36).slice(2, 8), name: tool.function.name, arguments: args }] });
  if (results.length) return { content: summarize(results[results.length - 1].content, { canAdd: !!has("add_to_plan") }), tool_calls: [] };
  const idMatch = text.match(CODE);
  let t;
  if (/calendar|\.ics|remind/.test(text) && (t = has("export_calendar"))) return call(t, {});
  if (idMatch && /remove|delete|drop/.test(text) && (t = has("remove_from_plan"))) return call(t, { id: idMatch[1].toUpperCase() });
  if (idMatch && /add|plan|save/.test(text) && (t = has("add_to_plan"))) return call(t, { id: idMatch[1].toUpperCase() });
  if (/my plan|what.*plan/.test(text) && (t = has("get_plan"))) return call(t, {});
  if (/profile|what (do|did) i (fill|enter)/.test(text) && (t = has("get_profile_status"))) return call(t, {});
  const named = text.match(/(?:search|look up|tell me about)\s+(?:for\s+)?(?:the\s+)?([a-z0-9][a-z0-9 .'&-]{2,40})/);
  if (named && (t = has("search_scholarships"))) return call(t, { query: named[1].replace(/\s*(scholarships?|awards?)\s*$/, "").trim() });
  if ((t = has("eligibility_checker"))) return call(t, { request: lastUser.content });
  if ((t = has("check_eligibility"))) return call(t, { keywords: keywordsFrom(text) });
  if ((t = tools.find((x) => x.function.name.startsWith("peer_")))) return call(t, { request: lastUser.content.slice(0, 300) });
  return { content: "In demo mode I can check scholarships, add one to your plan (say its code, like FS-01) and make a calendar file.", tool_calls: [] };
}

function keywordsFrom(text) {
  const words = ["stem", "engineering", "nursing", "business", "art", "community", "leadership", "first-generation", "computer", "need-based", "service", "any-major"];
  const tokens = text.split(/[^a-z-]+/);
  const out = words.filter((w) => tokens.includes(w));
  if (/first[- ]gen/.test(text) && !out.includes("first-generation")) out.push("first-generation");
  if (/\bscience|\bmath|\btech/.test(text) && !out.includes("stem")) out.push("stem");
  return out.join(" ");
}

const due = (s) => (s.deadline ? `due ${s.deadline}` : "deadline not posted yet");

export function summarize(content, { canAdd = false } = {}) {
  if (content.startsWith("Error from tool")) return "I could not do that: " + content.replace(/^Error from tool:\s*/, "");
  let out;
  try { out = JSON.parse(content); } catch { return content; }
  if (out.status === "cancelled") return "Okay, I did not do it.";
  if (out.status === "unknown") return "I am not sure that went through. Please check the page before trying again.";
  const r = out.result || {};
  if (r.answer !== undefined) {
    // Relaying an inner agent's answer: add the "save one" hint only where saving works.
    const text = r.partner ? `From the partner site ${r.partner}:\n${r.answer}` : String(r.answer);
    const inPlan = new Set((text.match(/\[in plan: ([^\]]*)\]/)?.[1] || "").split(",").filter(Boolean));
    const first = [...text.matchAll(/^- ([A-Z]{1,4}-\d{2,4}) /gm)].map((m) => m[1]).find((id) => !inPlan.has(id));
    const clean = text.replace(/\n?\[in plan: [^\]]*\]/, "");
    return canAdd && first && /You look eligible/.test(clean) ? `${clean}\nSay "add ${first} to my plan" to save one.` : clean;
  }
  if (Array.isArray(r.eligible)) {
    const lines = [];
    if (r.eligible.length) {
      lines.push(`You look eligible for ${r.eligible.length} (soonest deadline first):`);
      const shown = r.shown_on_page ? r.eligible.slice(0, 5) : r.eligible;
      for (const s of shown) {
        if (r.shown_on_page) lines.push(`- ${s.id} ${s.name}: ${s.amount}, ${due(s)}.`);
        else lines.push(`- ${s.id} ${s.name}: ${s.amount}, ${due(s)}. ${s.why}${s.also_check ? `\n  Also check: ${s.also_check}` : ""}${s.url ? `\n  Official page: ${s.url}` : ""}`);
      }
      if (r.shown_on_page) lines.push(`${r.eligible.length > shown.length ? `Plus ${r.eligible.length - shown.length} more. ` : ""}All ${r.eligible.length} are on the Matches cards, with why you qualify, what else to check and the official link.`);
    } else lines.push("I found no open scholarships you clearly qualify for yet.");
    if (r.check_first?.length) {
      lines.push(`Check one thing first (${r.check_first.length}): they fit what FairShot can check, but have a rule it can't:`);
      for (const s of r.check_first.slice(0, r.shown_on_page ? 3 : 99)) lines.push(`- ${s.id} ${s.name} (${due(s)}): ${s.gate}`);
      if (r.shown_on_page && r.check_first.length > 3) lines.push(`  (${r.check_first.length - 3} more on the cards)`);
    }
    if (r.maybe?.length) {
      lines.push(`Can't confirm ${r.maybe.length} without more info:`);
      for (const s of r.maybe) lines.push(`- ${s.id} ${s.name}: needs ${s.missing.join(", ")}`);
    }
    if (r.not_open_yet?.length) lines.push(`Not open yet (watch these): ${r.not_open_yet.map((s) => s.name).join("; ")}.`);
    if (r.closed) lines.push(`${r.closed} more already closed for this year.`);
    if (r.note) lines.push(r.note);
    const saved = r.eligible.filter((s) => s.in_plan).map((s) => s.id);
    if (saved.length) lines.push(`[in plan: ${saved.join(",")}]`);
    if (r.checked_on) lines.push(`Official pages checked ${r.checked_on}. Always confirm on the official page before applying.`);
    const next = r.eligible.find((s) => !s.in_plan);
    if (canAdd && next) lines.push(`Say "add ${next.id} to my plan" to save one.`);
    return lines.join("\n");
  }
  if (Array.isArray(r.results)) return r.results.length ? "Matches:\n" + r.results.map((s) => `- ${s.id} ${s.name}: ${s.amount}, ${due(s)}`).join("\n") : "No scholarship matches that.";
  if (r.removed) return `Removed ${r.removed} from your plan. You have ${r.count} left.`;
  if (r.added) return `Added ${r.added.name} to your plan. You have ${r.count} in your plan.`;
  if (Array.isArray(r.plan)) return r.plan.length ? "Your plan:\n" + r.plan.map((s) => `- ${s.name}, ${due(s)}`).join("\n") : "Your plan is empty.";
  if (r.file) return `Made ${r.file} with ${r.events} deadline reminders${r.skipped ? ` (${r.skipped} with no posted date left out)` : ""}.`;
  if (r.ok === false) return r.reason || "The site refused that.";
  if (Array.isArray(r.filled)) return r.filled.length ? `Your profile has: ${r.filled.join(", ")}.` : "Your profile is empty. Fill it in on the page.";
  return r.message || "Done.";
}
