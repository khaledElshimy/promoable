# Mock API for GitHub Pages staging (Path B)

Pages is static, so the game runs with ?mock=1 behaviour by default on staging.

- GET campaign: fetch ./mock-api/campaign-<id>.json
- POST /draw: the real prize engine module runs in the browser against the config; daily caps counted in localStorage per Africa/Cairo calendar day.
- POST /leads: stored in localStorage key promoable_leads with terms version terms_2026_12 and marketing flag as a separate field.
- POST /events: each event uses the Sprint 48 envelope (schema_version "1", event_id) and is pushed to window.__promoableEvents and logged to the console, so QA can capture payloads for game_start, lead_submit, score, prize, game_finish.

Switch to the real API by setting apiBase in the campaign URL once Path A staging exists.
