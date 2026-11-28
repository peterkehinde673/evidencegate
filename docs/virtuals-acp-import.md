# Virtuals ACP job-history import

EvidenceGate can locally review a job-history JSON file exported by the authenticated Virtuals ACP CLI. It does not connect to ACP, read CLI credentials, sign transactions, inspect escrow, or approve, reject, complete, or pay for a job.

## Export and import

Run this from a terminal where the official ACP CLI is configured:

```sh
acp job history --job-id <id> --chain-id <chain> --json
```

Save the JSON output to a local file, open EvidenceGate, choose **Load ACP JSON**, and select the file. The import supports the CLI's current v2 history shape: `protocol: "v2"`, `jobId`, `chainId`, `status`, and `entries`. An entry is either a system event or a message with a `contentType` and string `content`.

The importer uses the first `requirement` message and the most recent `deliverable` message. It displays the imported job status as reported by that file and records entry and message counts. It does not infer acceptance criteria. Add the criteria you want to review yourself, then choose **Review locally · no paid call**.

## What the local review means

- The JSON file is user-selected input. EvidenceGate does not verify who exported it, whether it was altered, or whether its job status matches current chain state.
- A criterion marked `present_in_deliverable` only means its text appears as a case-insensitive substring in the selected deliverable. It does not establish semantic compliance.
- A criterion marked `not_found_in_deliverable` may still be satisfied using different wording or evidence outside the deliverable text.
- Local review sends no Telegraph request, incurs no paid call, and takes no ACP action.
- The import is limited to a 2 MB file, 2,000 history entries, 500,000 characters per message, an 8,000-character generated task brief, and a 12,000-character deliverable. Oversized content is rejected instead of silently truncated.

The CLI command and v2 history types are documented in the [official ACP CLI repository](https://github.com/Virtual-Protocol/acp-cli). ACP's job and message concepts are described in the [official ACP concepts documentation](https://os.virtuals.io/acp/concepts/).
