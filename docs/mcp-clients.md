# Connect EvidenceGate to OpenClaw or Hermes

This app includes a stdio MCP server with one tool: `review_agent_work`. The tool can make paid Telegraph requests using the configured Anjoman balance. Do not enable it for unattended use without a host-level approval policy and an authorized budget.

## 1. Store the Anjoman key in a private file

The launcher accepts `TELEGRAPH_API_KEY` from its environment. When an MCP host filters child-process environment variables, it can instead read the key from `~/.config/telegraph/evidencegate.key`. The file must contain only the key and be readable by the current user.

```sh
mkdir -p "$HOME/.config/telegraph"
chmod 700 "$HOME/.config/telegraph"
read -rsp 'Anjoman API key (input hidden): ' key
printf '%s' "$key" > "$HOME/.config/telegraph/evidencegate.key"
unset key
chmod 600 "$HOME/.config/telegraph/evidencegate.key"
```

Never put the key in a repository, a shared config file, or a tool-call argument. The launcher checks that the file is a regular non-symlink file and, on POSIX systems, has no group or other permissions. It emits setup errors to stderr and never prints the key.

## 2. Install the pinned app command

The public repository exposes an `evidencegate-mcp` command pinned to release tag `v0.1.0`. The first start downloads it from GitHub through npm; later starts use npm's cache. It requires Node.js 20+ and npm. The launcher starts MCP directly and does not need the web server running.

## OpenClaw

Add a stdio server in OpenClaw's `mcp.servers` configuration. Replace the example path with the actual absolute path on the machine running the OpenClaw Gateway:

```json5
{
  mcp: {
    servers: {
      evidencegate: {
        command: "npx",
        args: ["--yes", "--package=git+https://github.com/peterkehinde673/evidencegate.git#v0.1.0", "evidencegate-mcp"],
        enabled: true,
        requestTimeoutMs: 150000,
        connectionTimeoutMs: 10000,
        supportsParallelToolCalls: false
      }
    }
  }
}
```

Then check that OpenClaw can discover the tool without calling it:

```sh
openclaw mcp doctor evidencegate --probe
```

The probe initializes the MCP connection and lists capabilities. It does not call `review_agent_work` and does not make a paid request. OpenClaw supports stdio servers through `mcp.servers`; see its [MCP connection guide](https://docs.openclaw.ai/tools/mcp) and [MCP configuration reference](https://docs.openclaw.ai/gateway/config-extensions).

## Hermes Agent

Add a stdio server to `~/.hermes/config.yaml`. Replace the example path with the actual absolute path:

```yaml
mcp_servers:
  evidencegate:
    command: npx
    args:
      - --yes
      - --package=git+https://github.com/peterkehinde673/evidencegate.git#v0.1.0
      - evidencegate-mcp
    enabled: true
    timeout: 180
    connect_timeout: 10
    supports_parallel_tool_calls: false
```

Restart Hermes and confirm it discovers `mcp_evidencegate_review_agent_work`. Hermes filters the environment passed to stdio servers; the launcher therefore reads the owner-only key file instead of requiring the key in `config.yaml`. See the [Hermes MCP setup](https://github.com/NousResearch/hermes-agent/blob/main/skills/autonomous-ai-agents/hermes-agent/references/native-mcp.md) and [configuration reference](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/reference/mcp-config-reference.md).

### Run from a local checkout instead

If you prefer not to have npm fetch the pinned package, clone the public repository and configure `command: "node"` with the absolute path to `scripts/mcp-launcher.mjs` in OpenClaw, or `command: node` with that path in Hermes. The launcher also works from the app folder inside a full miner checkout.

## Paid-call approval

Before each tool call, the agent must explain which checks it intends to run and obtain approval from the user. It may set `confirm_paid_requests: true` only after that approval. This flag is a request guard, not proof of approval; configure the host's own tool-approval controls as well. The tool limits each review to four paid requests, sends them sequentially, and does not retry timeouts.

Connection discovery is free. Calling `review_agent_work` can spend balance. A call with `checks: ["fact_check"]` can produce up to three paid requests if three claims are supplied; combined checks must still fit the four-request limit.
