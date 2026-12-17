# Deploy FairShot (two free static sites)

Recommended: Netlify, two sites, drag and drop. Netlify reads the `_headers` file the build writes (CORS for the public JSON files and the bridge framing rule). Cloudflare Pages also reads `_headers`. GitHub Pages ignores `_headers`, and all your GitHub Pages project sites share ONE origin (`you.github.io`), so it can host only one of the two sites.

## Steps
1. You: sign in to Netlify (free) and create two sites by dragging any folder onto https://app.netlify.com/drop , then rename them in Site settings, for example `fairshot-scholarships` and `fairshot-counselor-desk`. Their addresses become `https://fairshot-scholarships.netlify.app/` and `https://fairshot-counselor-desk.netlify.app/`. (Names are examples; pick free ones.)
2. build with those exact addresses:
   `node tools/build.mjs --fairshot https://fairshot-scholarships.netlify.app/ --counselor https://fairshot-counselor-desk.netlify.app/`
3. You: in each site's "Deploys" tab, drag `dist/fairshot` onto the FairShot site and `dist/counselor` onto the Counselor Desk site.
4. run the official checker on both public URLs (no `--local-site` needed):
   `node reference/agentic-web/conformance/check_site.mjs https://fairshot-scholarships.netlify.app/`
   `node reference/agentic-web/conformance/check_site.mjs https://fairshot-counselor-desk.netlify.app/`
   Then click through the partner flow on the live Counselor Desk (consent box, answer, trace).

## Checks after deploy
- `curl -sI https://<fairshot>/agent-manifest.json` shows `access-control-allow-origin: *`.
- `curl -sI https://<fairshot>/bridge.html` shows `content-security-policy: frame-ancestors https://<counselor-origin>` and nothing else in that header.
- The site must stay up and free until Jan 18, 2027 (end of judging).
