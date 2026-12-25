# SehatDesa — Open Agentic Village Health Post

An open agentic website built for the **Open Agentic Web Challenge** (Cognizant),
conforming to the **Worldwide Agentic Web MVP Profile 0.3**
([spec](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)).

**Live site:** https://bubu-agent.github.io/sehatdesa-agentic-web/

## The problem

In rural Indonesia, the nearest clinic is often a guess: people do not know
which health post is open, how far it is, whether the medicine they need is in
stock, or how to book a visit. SehatDesa puts a small agent network on an
ordinary website so a visitor can ask in plain language — in English or Bahasa
Indonesia — and get grounded answers, then book a visit.

## What it does

- **Symptom triage** — `triage_agent` returns an urgency level
  (`self-care` / `see-health-worker-soon` / `urgent`) with red flags to watch
  for. Guidance only, never a diagnosis; red-flag symptoms mean "go to the
  hospital now".
- **Nearest clinic finder** — `facility_agent` reads the site's facility
  directory through the `website_get_facilities` site action (never invented).
- **Visit booking** — `website_get_visit_slots` lists free slots;
  `website_book_visit` stores the booking only after the browser asks the
  visitor to confirm. A write whose outcome is unknown is reported as unknown
  and never retried blindly.
- **Cross-site pharmacy peer** — when the visitor asks about medicine stock,
  the runtime asks for consent, then loads the `apotek_stock` network from the
  Apotek SehatDesa peer site
  (https://bubu-agent.github.io/sehatdesa-apotek/) and runs it locally in the
  visitor's browser. The peer never receives the visitor's LLM key and cannot
  change the caller's router. Peer links live in `links.json`.
- **Pluggable inference (BYOK)** — default router is Mozilla Otari
  (`https://api.otari.ai/api/v1`). The visitor can enter their own key and
  model in Settings; the key stays in the browser and is sent only to the
  router. **Demo mode (on by default)** runs the whole network on built-in
  rules with no key, so anyone — including the judges — can try every feature
  with zero setup.
- **Conformance auditor** — `auditor.html` runs the seven interoperability
  checks from spec section 6 against any open agentic website URL. It is the
  extra community tool built for this project.

## The published artifacts (spec section 3.3)

| File | What it is |
| --- | --- |
| `agent-manifest.json` | Site index: network, front agent, LLM router, peer policy, linking |
| `sehatdesa_health_post.network.json` | Resolved Neuro SAN network definition (data-only JSON) |
| `links.json` | Peer-network link map (`apotek_stock` → peer URL) |
| `js/runtime.js` | Zero-dependency browser runtime (validation, agent loop, peer loading, budgets, consent) |
| `.well-known/agent-card.json` | Optional A2A Agent Card |

## How the runtime works

`js/runtime.js` (plain ES module, no dependencies):

1. Validates the manifest and the network (duplicate/missing agent
   references, invalid front agent) before any model call.
2. Runs the agent loop: front agent → internal agents → registered site
   actions, with OpenAI-compatible tool calls.
3. Loads peer networks per spec 3.2: parse the peer URL, fetch the peer
   manifest, require an exact network-name match, validate, then run the peer
   locally with the caller's router, model and limits.
4. Enforces budgets (max 12 steps, depth 3, 5 remote calls, 120 s) and fails
   closed: invalid networks, denied origins and over-budget requests stop
   with a visible error.
5. Private context (`sly_data`) is deny-by-default; only the explicitly
   allowed field `visit_id` may pass to a peer.
6. Exposes `window.OpenAgenticWeb` (`manifest`, `run`, `callTool`,
   `getState`) so other sites and agents can drive this site.

## Run it locally

```sh
python3 -m http.server 8080
# open http://localhost:8080/
```

No build step, no backend, no key required (Demo mode).

## Tests

`~/workspace/hackathon-cognizant/tests-e2e.mjs` (not shipped) drives the runtime in Node with a mock
fetch serving both origins: manifest/network validation, all four sample
flows (triage, facility finder, booking, peer stock), red-flag urgency, and
the auditor against both sites — 17 checks, all passing.

## Data

Facility and stock data are a small **sample dataset** for the Jatiwangi area
used for the demo, not live health records. Triage is guidance only — a health
worker must confirm it.

## License

MIT. See `LICENSE`.
