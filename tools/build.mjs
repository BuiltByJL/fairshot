// Static hosting build: copies each site into dist/ as a self-contained folder
// (its own runtime/ and styles), and points the two sites at each other's PUBLIC
// addresses. Upload dist/fairshot and dist/counselor to any static host (GitHub
// Pages, Netlify, Cloudflare Pages). No server code is needed.
// Usage:
//   node tools/build.mjs --fairshot https://fairshot.netlify.app/ --counselor https://counselor-desk.netlify.app/
//   node tools/build.mjs            (local test: http://localhost:8190/ and http://localhost:8191/)
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["scholarships.candidate.json"]);

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const slash = (u) => (u.endsWith("/") ? u : u + "/");

export async function build({ fairshot, counselor, out = join(root, "dist"), allowSameOrigin = false }) {
  const fairBase = slash(new URL(fairshot).href);
  const counselorBase = slash(new URL(counselor).href);
  const fairOrigin = new URL(fairBase).origin;
  const counselorOrigin = new URL(counselorBase).origin;
  for (const u of [fairBase, counselorBase]) {
    const h = new URL(u);
    if (h.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(h.hostname)) throw new Error(`${u} must use https (spec 3.2)`);
  }
  // Two sites on one origin would share storage and skip the consent step (the
  // browser treats them as one site). The partner demo needs two origins.
  if (fairOrigin === counselorOrigin && !allowSameOrigin) throw new Error(`Both sites are on ${fairOrigin}. Host them on two different origins (for example two Netlify or Cloudflare Pages sites), or pass --allow-same-origin for a quick test.`);
  await rm(out, { recursive: true, force: true });
  const fairDir = join(out, "fairshot");
  const counselorDir = join(out, "counselor");
  const copyTree = (from, to) => cp(from, to, { recursive: true, filter: (src) => !SKIP.has(src.split("/").pop()) && !src.endsWith(".DS_Store") });
  await copyTree(join(root, "site"), fairDir);
  await copyTree(join(root, "peer"), counselorDir);
  for (const d of [fairDir, counselorDir]) await copyTree(join(root, "runtime"), join(d, "runtime"));
  await cp(join(root, "site/styles.css"), join(counselorDir, "styles.css"));

  await mkdir(join(counselorDir, "js"), { recursive: true });
  await cp(join(root, "site/js/eligibility.js"), join(counselorDir, "js/eligibility.js"));

  const editJson = async (file, fn) => { const j = JSON.parse(await readFile(file, "utf8")); fn(j); await writeFile(file, JSON.stringify(j, null, 2) + "\n"); };
  const fairNetUrl = fairBase + "fairshot";
  await editJson(join(fairDir, "agent-manifest.json"), (m) => { m.actions.bridge_origins = [counselorOrigin]; });
  await editJson(join(counselorDir, "agent-manifest.json"), (m) => {
    m.allowed_peers = [fairOrigin];
    m.linking.imports = [{ name: "fairshot", url: fairNetUrl }];
  });
  await editJson(join(counselorDir, "links.json"), (l) => { l.networks.counselor_desk.fairshot = fairNetUrl; });
  await editJson(join(counselorDir, "counselor_desk.network.json"), (n) => { n.link_labels = { [fairNetUrl]: "FairShot Scholarship Desk" }; });

  // Page security policy: the counselor page may frame only FairShot's bridge.
  const csp = (frameSrc) => `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; frame-src ${frameSrc}`;
  const setPage = async (file, frameSrc, partner) => {
    const html = (await readFile(file, "utf8")).replace(/class="partner" href="[^"]*"/, () => `class="partner" href="${partner.replaceAll("&", "&amp;")}"`);
    await writeFile(file, html.replace(/(<meta http-equiv="Content-Security-Policy" content=")[^"]*(")/, `$1${csp(frameSrc)}$2`));
  };
  await setPage(join(fairDir, "index.html"), "'none'", counselorBase);
  await setPage(join(counselorDir, "index.html"), fairOrigin, fairBase);

  // Header files for hosts that read them (Netlify, Cloudflare Pages). GitHub Pages
  // ignores them; .nojekyll stops it from hiding files.
  // Hosts merge every matching rule, so each Content-Security-Policy is set on exact
  // paths only: the bridge must never also get the pages' frame-ancestors 'self'.
  // Paths carry the site's folder (for example /fairshot/) when it is not at the root.
  const headers = (prefix, bridgeAncestors) => [
    `${prefix}*.json`, "  Access-Control-Allow-Origin: *", "",
    `${prefix}*`, "  X-Content-Type-Options: nosniff", "",
    `${prefix}`, "  Content-Security-Policy: frame-ancestors 'self'", "",
    `${prefix}index.html`, "  Content-Security-Policy: frame-ancestors 'self'", "",
    ...(bridgeAncestors ? [`${prefix}bridge.html`, `  Content-Security-Policy: frame-ancestors ${bridgeAncestors}`, ""] : []),
  ].join("\n");
  await writeFile(join(fairDir, "_headers"), headers(new URL(fairBase).pathname, counselorOrigin));
  await writeFile(join(counselorDir, "_headers"), headers(new URL(counselorBase).pathname, null));
  for (const d of [fairDir, counselorDir]) await writeFile(join(d, ".nojekyll"), "");
  return { fairBase, counselorBase, out };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await build({ fairshot: arg("fairshot", "http://localhost:8190/"), counselor: arg("counselor", "http://localhost:8191/"), allowSameOrigin: process.argv.includes("--allow-same-origin") });
  console.log(`Built ${r.out}\n  fairshot/  -> publish at ${r.fairBase}\n  counselor/ -> publish at ${r.counselorBase}`);
}
