// Parse and validate a published agent network (Neuro SAN data model, JSON form)
// BEFORE any model call. Spec 3.1: reject malformed networks, duplicate or missing
// references, an invalid front agent and unsupported executable definitions.
export function isUrlRef(ref) {
  return typeof ref === "string" && /^https?:\/\//i.test(ref);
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
    if (isAgent) {
      if (!t.function || typeof t.function.description !== "string") errors.push(`"${t.name}" needs function.description`);
      if (t.function && t.function.parameters && t.function.parameters.type !== "object") errors.push(`"${t.name}" parameters must be an object schema`);
      if (t.tools !== undefined && !Array.isArray(t.tools)) errors.push(`"${t.name}".tools must be a list`);
    }
  }
  for (const t of byName.values()) {
    for (const ref of Array.isArray(t.tools) ? t.tools : []) {
      if (isMcpRef(ref)) {
        if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(ref.url)) errors.push(`"${t.name}" MCP server URL must use https`);
        if (ref.tools !== undefined && (!Array.isArray(ref.tools) || ref.tools.some((x) => typeof x !== "string"))) errors.push(`"${t.name}" MCP tools must be a list of names`);
        continue;
      }
      if (typeof ref !== "string") { errors.push(`"${t.name}" has a tool reference that is neither a name, a URL nor an MCP server`); continue; }
      if (isUrlRef(ref)) {
        // Partner network URLs must parse and use https (plain http only for this computer).
        let u = null;
        try { u = new URL(ref); } catch { errors.push(`"${t.name}" has a partner URL that does not parse: ${ref}`); continue; }
        if (u.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) errors.push(`"${t.name}" partner URL must use https: ${ref}`);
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
export function filterSly(sly, rule) {
  const out = {};
  if (!sly || !rule) return out;
  if (Array.isArray(rule)) {
    for (const k of rule) if (typeof k === "string" && Object.hasOwn(sly, k)) out[k] = sly[k];
  } else if (typeof rule === "object") {
    for (const [k, v] of Object.entries(rule)) {
      if (!Object.hasOwn(sly, k) || v === false) continue;
      out[typeof v === "string" ? v : k] = sly[k];
    }
  }
  return out;
}
