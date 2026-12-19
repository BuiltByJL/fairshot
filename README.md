# FairShot: a private scholarship desk on the open agentic web

An open agentic website (Open Agentic Web MVP spec, profile 0.3) that helps low-income and first-generation high school seniors find real scholarships they qualify for. The site's own code checks every rule against a private profile that stays in the browser; agents explain results, act on the page, and ask before every change. A second site, Counselor Desk, calls FairShot as a partner network and shares only the fields its allow rule names.

## Run it locally (no installs; Node 22+)
```
node tools/serve.mjs     # FairShot http://localhost:8090 , Counselor Desk http://localhost:8091
npm test                 # Node's built-in test runner, scripted fake model, no network
```
Demo mode works with no AI key. On a blank profile, choose **See matches for a sample student**. Open **Try Counselor Desk with zero fields shared**, choose **Check privately** and allow once. FairShot sends public rules. Toggle lunch status or reduce the sample details to the smallest set that keeps the same possible matches. Manual checks and missing details can change. The scripted private check uses no AI provider. For the separate chat demo, choose **Find scholarships for this student**, and inspect the five fields before allowing the request. The trace below the chat shows what happened. To use a real model, open "AI model settings", pick a provider and paste a key with a low spending limit. The key stays in this browser and goes only to that provider.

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
The saved passes in `evidence/official-check-v2-*.txt` are for an earlier build. This revision passed the official check on both local sites on December 19, 2026, with the optional real model request skipped. Run the official check on both sites before submitting.
```
git clone --depth 1 https://github.com/cognizant-ai-labs/agentic-web reference/agentic-web
npm run check:official
```

## Layout
- `site/` FairShot: `agent-manifest.json`, `fairshot.network.json` (2 agents, 8 site actions), `links.json`, page, site actions, eligibility rules (`js/eligibility.js`), on-page safety self-test (`js/self-test.js`), bridge for partner reads, data (`data/scholarships.json` and `data/SOURCES-LOG.md`).
- `peer/` Counselor Desk: a second site that calls FairShot through its `/fairshot` link, sharing only allowed private fields.
- `runtime/` our browser runtime: `validate.js`, `engine.js` (agent loop, site actions, partners, consent, limits), `llm.js` (BYOK, streaming), `mcp.js` (MCP client), `demo-model.js`, `ui.js`, `bridge.js`, `schema.js`.
- `tools/` dev server, static build, static server, file checker.
- `tests/` automated tests; `tests/fixtures/` holds made-up records used only by tests.
- `evidence/` saved official conformance runs and screenshots.

## Data honesty
Each scholarship was read on its official page on the date in `checked_on`. Missing deadlines or amounts are stored as null with a note, never guessed. Rules the code cannot check are shown as "Check one thing first" or "Also check". Always confirm on the official page before applying.

## License
Apache-2.0 (see `LICENSE` and `NOTICE`).
