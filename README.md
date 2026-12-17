# FairShot: a private scholarship desk on the open agentic web

An open agentic website (Open Agentic Web MVP spec, profile 0.3) that helps low-income and first-generation high school seniors find real scholarships they qualify for. The site's own code checks every rule against a private profile that stays in the browser; agents explain results, act on the page, and ask before every change. A second site, Counselor Desk, calls FairShot as a partner network and shares only the fields its allow rule names.

## Run it locally (no installs; Node 22+)
```
node tools/serve.mjs     # FairShot http://localhost:8090 , Counselor Desk http://localhost:8091
npm test                 # Node's built-in test runner, scripted fake model, no network
```
Demo mode works with no AI key. To use a real model, open "AI model settings", pick a provider and paste a key with a low spending limit. The key stays in this browser and goes only to that provider.

## Publish as static files
```
node tools/build.mjs --fairshot https://YOUR-FAIRSHOT-HOST/ --counselor https://YOUR-COUNSELOR-HOST/
```
This writes `dist/fairshot/` and `dist/counselor/`, each self-contained (own `runtime/`, styles, `_headers`, `.nojekyll`) and wired to each other's public address. The two sites must be on two different origins (for example two Netlify or Cloudflare Pages sites); the build refuses one shared origin because the browser would treat them as one site and skip consent. See `DEPLOY.md`.

Test the static copy exactly as a plain host serves it:
```
node tools/build.mjs && node tools/static-serve.mjs dist/fairshot 8190 & node tools/static-serve.mjs dist/counselor 8191
```

## Conformance
The official check from the spec repo (`conformance/check_site.mjs`) passes on both sites, from the dev server and from the static copy. Saved runs: `evidence/official-check-*.txt`.
```
git clone --depth 1 https://github.com/cognizant-ai-labs/agentic-web reference/agentic-web
node reference/agentic-web/conformance/check_site.mjs http://localhost:8090/ --local-site
```

## Layout
- `site/` FairShot: `agent-manifest.json`, `fairshot.network.json` (2 agents, 7 site actions), `links.json`, page, site actions, eligibility rules (`js/eligibility.js`), on-page safety self-test (`js/self-test.js`), bridge for partner reads, data (`data/scholarships.json` and `data/SOURCES-LOG.md`).
- `peer/` Counselor Desk: a second site that calls FairShot through its `/fairshot` link, sharing only allowed private fields.
- `runtime/` our browser runtime: `validate.js`, `engine.js` (agent loop, site actions, partners, consent, limits), `llm.js` (BYOK, streaming), `mcp.js` (MCP client), `demo-model.js`, `ui.js`, `bridge.js`, `schema.js`.
- `tools/` dev server, static build, static server, file checker.
- `tests/` automated tests; `tests/fixtures/` holds made-up records used only by tests.
- `evidence/` saved official conformance runs and screenshots.

## Data honesty
Each scholarship was read on its official page on the date in `checked_on`. Missing deadlines or amounts are stored as null with a note, never guessed. Rules the code cannot check are shown as "Check one thing first" or "Also check". Always confirm on the official page before applying.

## License
Apache-2.0 (see `LICENSE` and `NOTICE`).
