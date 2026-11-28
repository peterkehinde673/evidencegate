# EvidenceGate

EvidenceGate is a local-first review desk for checking agent deliverables with Telegraph Miner `5530`. It creates a human-readable report with selected Intent responses, Engine-reported costs, response times, and signal hashes where returned. For each returned signal hash it also makes a separate read-only lookup and records the node's own hash-verification result, whether the intent and miner match the request, and whether the stored result matches the displayed receipt when available. This node-reported integrity check does not establish answer accuracy, source relevance, evaluation, or scoring. Signal lookup errors do not change the paid call's result. It sums costs only when every call includes a usable Engine-reported amount; otherwise the total is `Unavailable`. The same review engine is exposed as an MCP tool for OpenClaw and other compatible clients.

It never decides that work passed, approves a marketplace payment, or moves escrow. The exact-text check is a presence signal only; it does not establish that a criterion was actually met. Human reviewers can assess each acceptance criterion separately and export their local assessment with the receipt. They can optionally save up to eight receipts in this browser for later review; saved entries omit the task brief and deliverable.

## Telegraph Discord opportunity fit

The numbered use cases below refer to the Telegraph Discord opportunity post. The original post is not bundled with this app source, and these numbers are not Anjoman website mission IDs. EvidenceGate provides a reusable review workflow for these opportunities; the table distinguishes implemented pieces from integrations that are still absent.

| Discord opportunity | What this build supports | Integration boundary |
|---|---|---|
| 3 · Independent Enterprise Agent Verification | A task brief, deliverable, literal criteria-presence checklist, and optional specific Telegraph evidence checks. | Human review is required. It is not an autonomous pass/fail evaluator. |
| 1 · Enterprise Decision Assurance | A supplier/counterparty workflow using selected web-search and fact-check requests. | No Tencent ADP account or agent API integration is included yet. |
| 8 · Independent Agent Commerce Evaluation | Import a user-exported Virtuals ACP v2 job history, compare the latest deliverable with reviewer-supplied criteria, and record a local human assessment. | The import is user-provided and is not independently authenticated or chain-verified. No ACP API connection, escrow approval, payment, or wallet operation. |
| 5 · Independent Creative Quality Assurance | A public image or video URL can be sent to the corresponding registered Telegraph media Intent. | This does not generate media or certify brand compliance, factual claims, editing history, or every video frame. No BytePlus API is called. |
| 19 · OpenClaw/Hermes Native Telegraph Integration | A stdio MCP tool, `review_agent_work`, reuses the same bounded review engine. | MCP provides the agent interface; it does not supply Tencent, Virtuals, or BytePlus credentials. |

The web review form offers these paid Telegraph checks:

- `FACT_CHECK_GENERAL` for up to three specific claims entered by the user;
- `WEB_SEARCH_GENERAL` for one supplied research question;
- `SECURITY_REVIEW_GENERAL` for a supplied code or configuration excerpt;
- `CONTENT_VERIFICATION_GENERAL` for supplied content;
- `IMAGE_VERIFICATION_GENERAL` or `VIDEO_VERIFICATION_GENERAL` for one public HTTPS URL.

Workflow profiles provide suggested checks, but selecting a profile does not send a request. Each request must still be selected and submitted by the user. Successful results show the Engine-reported response, any discoverable evidence URLs, reported cost, elapsed time, and signal hash. For Fact Check, EvidenceGate flags `Unverified` or missing source/reasoning fields as insufficient evidence. For web search, it flags missing answer text or source entries. These are local completeness warnings, not Telegraph's evaluator or a substitute for checking sources. JSON and Markdown downloads exclude the task brief and deliverable by default; the user can opt in to include that local context in the downloaded file.

An existing EvidenceGate JSON receipt can be loaded in the browser to review it locally, without a paid Telegraph request. Use **Verify signal records · read-only** to look up its returned hashes without repeating the paid calls. The lookup does not send the API key; it compares the stored result with the receipt, records the node's integrity flag, checks miner/Intent metadata, and displays the source titles and excerpts recorded in the signal when available. Reviewers can mark each source as supporting, contradicting, unrelated, or inconclusive. These annotations remain in browser memory and are included only in the JSON, Markdown, and copied-summary exports. EvidenceGate does not judge source relevance or accuracy. This is not a local re-computation of the hash or a quality/scoring check. The app re-assesses Fact Check completeness for older receipts that do not yet include that warning.

Reviewers can assess each acceptance criterion as met, partially met, unmet, or unable to verify, and can record evidence notes and an overall conclusion. For image and video checks, they can open the submitted public asset in a separate tab and inspect it against the task requirements. EvidenceGate does not score visual quality or verify every frame. Annotations stay in page memory until the receipt is downloaded or copied. The reviewer can separately choose **Save on this device** to keep the receipt and annotations in browser storage; that action omits the task brief and deliverable, asks for confirmation, and does not contact Telegraph. Saved receipts may still contain criteria, case references, provider results, source excerpts, and reviewer notes. Browser storage is not encrypted or synchronized, and users can delete individual entries or clear the library. These annotations do not modify the Miner’s answer or declare that work passed.

When Fact Check has insufficient evidence, the page can prepare a separate `WEB_SEARCH_GENERAL` request using the same claim. It only fills the form; it does not call Telegraph. The user must review it, reconfirm the paid-request notice, and submit separately.

### Virtuals ACP job-history import · opportunity #08

The page can load a JSON history exported by the authenticated Virtuals ACP CLI. From a terminal where that CLI is already configured, run `acp job history --job-id <id> --chain-id <chain> --json`, save the JSON output, and select **Load ACP JSON**. EvidenceGate copies the first requirement message, the latest deliverable message, job identifiers, reported status, and entry counts into the local review. Add your own acceptance criteria; the app does not infer them from the requirement.

The import makes no network request and does not read ACP credentials. EvidenceGate does not authenticate the selected file, verify its chain state, or call ACP actions. The local text-presence indicator is not proof of fulfillment. See [Virtuals ACP import notes](docs/virtuals-acp-import.md) for the accepted format and limits.

Each review is capped at four requests. Requests run sequentially, timeout after 25 seconds, and are never retried automatically. A failed or timed-out request may still have reached the upstream service and may be billable. Receipts retain the runtime request URL, available HTTP status, `CF-Ray` and request-ID headers, plus the original transport exception and cause when available. URL credentials, query values, authorization tokens, and the request body are omitted or redacted. Redirects are not followed, so a redirect response can be reported without forwarding the API key.

## Run locally

Requires Node.js 20 or newer and an Anjoman API key with Miner `5530` access and available balance.

```sh
# From the full miner repository, first run: cd apps/evidence-gate
# From an app-only checkout, run from the app repository root.
read -rsp "Anjoman API key (input hidden): " TELEGRAPH_API_KEY
printf '\n'
export TELEGRAPH_API_KEY
npm start
```

Press Ctrl+C to stop the app, then run `unset TELEGRAPH_API_KEY`. Do not paste the key into the browser, source files, or a committed configuration. The default address is `http://127.0.0.1:4173`; the service binds to loopback and does not persist reviews on the server. Browser-local saved receipts remain in that browser until deleted. The status indicator confirms only that a key string is loaded; it does not validate the key, balance, or upstream access. The key is used by the server only and is never returned by `/api/health`.

Optional settings:

- `PORT` — local HTTP port; default `4173`.
- `HOST` — loopback bind address; default `127.0.0.1`. The server rejects non-loopback addresses because no user authentication is implemented.
- `TELEGRAPH_API_BASE_URL` — default `https://backend.telegraphprotocol.com`.
- `TELEGRAPH_SIGNAL_BASE_URL` — default `https://devnode.telegraphprotocol.com`; used for read-only signal lookups. See the [signal lookup documentation](https://anjoman.ai/docs/using/inference-paths).
- `TELEGRAPH_MINER_ID` — default `5530`.

EvidenceGate's local server and MCP process prefer IPv4 when Node resolves hostnames. This helps on networks where IPv6 is unavailable; it does not change the device's DNS resolver or guarantee that the selected IPv4 route is reachable.

When a review is submitted, the server calls `POST /engine/ask/{minerId}` using canonical `{ intent, params }` requests. The task brief, deliverable, and criteria are not sent automatically. Only the check-specific fields are sent: claims, research question, security excerpt, content, or asset URL. A user may choose to paste similar text into one of those fields; doing so sends it to Telegraph. The interface requires explicit paid-request confirmation for every review.

### Miner provider setup and empty results

The local `TELEGRAPH_API_KEY` authenticates and pays for the request to Miner `5530`; it does not configure the Miner’s upstream data providers. Those provider credentials belong in the active Miner service’s secret environment, not in this local app:

- `GOOGLE_FACT_CHECK_API_KEY` configures `FACT_CHECK_GENERAL`.
- `JINA_API_KEY` configures `WEB_SEARCH_GENERAL`.

These providers are independent. A Fact Check response marked `Unverified` with no sources may mean there was no matching published rating or that the provider was unavailable or unconfigured. The response receipt alone may not distinguish those cases; the Miner’s structured uncertainty code or service log can. Likewise, an unconfigured Web Search source returns an explicit insufficient-evidence response. Do not treat an empty result as evidence that a claim is false or that a URL or subject is safe. A provider configuration change requires a new request to verify; do not repeat a paid request unless you want to check that provider path.

## OpenClaw and Hermes MCP

The stdio server exposes `review_agent_work` for OpenClaw and Hermes. Use the owner-only key-file launcher and client configuration in [`docs/mcp-clients.md`](docs/mcp-clients.md). A connection probe lists capabilities without making a paid request. The tool requires a paid-request confirmation flag, but the MCP host must also obtain human approval before calling it. The flag is a guard, not proof of approval.

## Privacy and operational limits

- No database, analytics, or automatic report upload is used. A report stays in page memory unless the user downloads it or explicitly saves it in browser storage. Saved receipts omit the task brief and deliverable, but may contain provider responses, source excerpts, and reviewer notes; browser storage is not encrypted.
- Do not submit secrets, private source code, confidential company information, private evaluation material, or answer keys. Telegraph requests may be visible in platform feeds; review the platform's disclosure rules before using sensitive material.
- The image and video URL is sent to Telegraph. EvidenceGate itself does not fetch or resolve the URL; its checks reject obvious local hostnames and IP literals but cannot verify the destination behind a DNS name.
- The browser cannot trigger a review on page load. A user must select checks, confirm paid requests, and submit.
- No changes are made to the miner's runtime, manifest, registration, or production service by this app.

## Current scope

This app-only public repository contains the EvidenceGate source; the miner repository is separate. The app still runs locally. Tencent ADP and Virtuals ACP are not directly connected: ACP history is imported from a user-exported CLI file only. No wallet or escrow actions are implemented, and no public deployment is configured. Those integrations need their own credentials, platform-specific consent, and a separately reviewed implementation before they can be represented as live features.
