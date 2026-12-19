// Parse and validate a published agent network (Neuro SAN data model, JSON form)
// BEFORE any model call. Spec 3.1: reject malformed networks, duplicate or missing
// references, an invalid front agent and unsupported executable definitions.
import { validParameters } from "./schema.js";

export function isUrlRef(ref) {
  return typeof ref === "string" && /^https?:\/\//i.test(ref);
}

export function safeEndpoint(url) {
  if (typeof url !== "string" || !isUrlRef(url) || !URL.canParse(url)) return false;
  const u = new URL(url);
  return !u.username && !u.password && (u.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
}

// An MCP server descriptor: { "url": "https://tools.example/mcp", "tools": ["search"] } (spec 2.1).
export function isMcpRef(ref) {
  return !!ref && typeof ref === "object" && !Array.isArray(ref) && typeof ref.url === "string";
}

export function validateNetwork(network, frontMan) {
  const errors = [];
  if (!network || typeof network !== "object" || Array.isArray(network)) {
    return { ok: false, errors: ["network is not a JSON object"], byName: new Map() };
  }
  const tools = network.tools;
  if (!Array.isArray(tools) || tools.length === 0) errors.push("network.tools must be a non-empty list");
  const byName = new Map();
  for (const [i, t] of (Array.isArray(tools) ? tools : []).entries()) {
    if (!t || typeof t.name !== "string" || !t.name) { errors.push(`tools[${i}] has no name`); continue; }
    if (byName.has(t.name)) errors.push(`duplicate agent or tool name "${t.name}"`);
    byName.set(t.name, t);
    if (t.class !== undefined) errors.push(`"${t.name}" uses a coded tool (class), which this runtime does not run`);
    const isAgent = t.function !== undefined;
    if (!isAgent && t.tools !== undefined && !Array.isArray(t.tools)) errors.push(`"${t.name}".tools must be a list`);
    if (!isAgent && t.toolbox === undefined) errors.push(`"${t.name}" is neither an agent (function) nor a site action (toolbox)`);
    if (t.toolbox !== undefined && (isAgent || typeof t.toolbox !== "string" || !t.toolbox)) errors.push(`"${t.name}" has an invalid toolbox`);
    if (isAgent) {
      if (t.instructions !== undefined && typeof t.instructions !== "string") errors.push(`"${t.name}" has invalid instructions`);
      if (!t.function || typeof t.function.description !== "string") errors.push(`"${t.name}" needs function.description`);
      if (t.function?.parameters !== undefined && !validParameters(t.function.parameters)) errors.push(`"${t.name}" parameters must be an object schema`);
      if (t.tools !== undefined && !Array.isArray(t.tools)) errors.push(`"${t.name}".tools must be a list`);
    }
  }
  for (const t of byName.values()) {
    for (const ref of Array.isArray(t.tools) ? t.tools : []) {
      if (isMcpRef(ref)) {
        if (!safeEndpoint(ref.url)) errors.push(`"${t.name}" MCP server URL must use https`);
        if (ref.tools !== undefined && (!Array.isArray(ref.tools) || ref.tools.some((x) => typeof x !== "string"))) errors.push(`"${t.name}" MCP tools must be a list of names`);
        continue;
      }
      if (typeof ref !== "string") { errors.push(`"${t.name}" has a tool reference that is neither a name, a URL nor an MCP server`); continue; }
      if (isUrlRef(ref)) {
        // Partner network URLs must parse and use https (plain http only for this computer).
        if (!safeEndpoint(ref)) errors.push(`"${t.name}" partner URL must use https: ${ref}`);
        continue;
      }
      if (ref.startsWith("/")) continue; // links.json name, resolved at run time with consent
      if (!byName.has(ref)) errors.push(`"${t.name}" calls missing agent or tool "${ref}"`);
    }
  }
  const front = byName.get(frontMan);
  if (!frontMan || !front) errors.push(`front agent "${frontMan}" is not in the network`);
  else if (front.function === undefined) errors.push(`front agent "${frontMan}" is not an agent`);
  return { ok: errors.length === 0, errors, byName };
}

// Private context (sly_data) filter. Rule may be a list of names, or a dict of
// name -> true/false/"renamed". Anything not named is dropped (deny by default).
export function filterSly(sly, rule, fields = []) {
  const entries = [];
  const grants = Array.isArray(rule) ? rule.map(k => [k, true])
    : rule && typeof rule === "object" ? Object.entries(rule) : [];
  for (const [key, value] of grants) {
    if (typeof key !== "string" || !key || !Object.hasOwn(sly || {}, key)) continue;
    const alias = value === true ? key : value;
    if (typeof alias !== "string" || !alias.trim()) continue;
    entries.push([alias, sly[key]]);
    fields.push(alias === key ? key : `${key} (as ${alias})`);
  }
  return Object.fromEntries(entries);
}
