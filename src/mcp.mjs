import readline from "node:readline";
import { setDefaultResultOrder } from "node:dns";
import { reviewWork } from "./core.mjs";

setDefaultResultOrder("ipv4first");

const apiKey = process.env.TELEGRAPH_API_KEY;
const apiBase = (process.env.TELEGRAPH_API_BASE_URL || "https://backend.telegraphprotocol.com").replace(/\/$/, "");
const signalBase = (process.env.TELEGRAPH_SIGNAL_BASE_URL || "https://devnode.telegraphprotocol.com").replace(/\/$/, "");
const minerId = process.env.TELEGRAPH_MINER_ID || "5530";
const protocolVersion = "2024-11-05";

const tool = {
  name: "review_agent_work",
  title: "Review agent work with Telegraph evidence",
  description: "Compare an agent deliverable with its task context, run explicitly selected paid Telegraph checks against Miner 5530, and return the results plus a read-only lookup of each returned signal hash. Signal lookup reports the node's own integrity check, not answer quality or scoring. This tool never approves payment or declares work passed.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["mission", "taskBrief", "deliverable", "checks", "confirm_paid_requests"],
    properties: {
      mission: { type: "string", enum: ["agent_verification", "enterprise_decision", "marketplace_job", "creative_quality"] },
      taskBrief: { type: "string", minLength: 1, maxLength: 8000 },
      deliverable: { type: "string", minLength: 1, maxLength: 12000 },
      case_reference: { type: "string", maxLength: 200 },
      acceptance_criteria: { type: "array", maxItems: 10, items: { type: "string", maxLength: 240 } },
      claims_to_verify: { type: "array", maxItems: 3, items: { type: "string", maxLength: 500 } },
      research_question: { type: "string", maxLength: 1000 },
      security_target: { type: "string", maxLength: 12000 },
      verification_content: { type: "string", maxLength: 8000 },
      asset_kind: { type: "string", enum: ["image", "video"] },
      asset_url: { type: "string", maxLength: 2048 },
      checks: {
        type: "array",
        minItems: 1,
        maxItems: 5,
        uniqueItems: true,
        items: { type: "string", enum: ["fact_check", "web_search", "security_review", "content_verification", "media_verification"] }
      },
      confirm_paid_requests: { type: "boolean", const: true }
    }
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
};

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function rpcError(id, code, message) {
  write({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

async function dispatch(message) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(message?.id, -32600, "Invalid JSON-RPC request.");
  }
  const id = message.id;
  const params = message.params && typeof message.params === "object" ? message.params : {};
  if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") return;
  if (message.method === "initialize") {
    return write({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "telegraph-evidence-gate", version: "0.1.0" },
        instructions: "This tool spends the configured Anjoman balance. Obtain human approval before each call and set confirm_paid_requests=true only after approval. Outputs are advisory and require human review."
      }
    });
  }
  if (message.method === "ping") return write({ jsonrpc: "2.0", id, result: {} });
  if (message.method === "tools/list") return write({ jsonrpc: "2.0", id, result: { tools: [tool] } });
  if (message.method === "tools/call") {
    if (params.name !== tool.name) return rpcError(id, -32602, "Unknown EvidenceGate tool.");
    const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
    try {
      const report = await reviewWork(args, { apiKey, apiBase, signalBase, minerId, timeoutMs: 25000 });
      return write({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(report, null, 2) }], isError: false } });
    } catch (error) {
      const messageText = error?.name === "ReviewInputError" || error?.name === "ConfigurationError"
        ? error.message
        : "EvidenceGate could not process the review. No retry was attempted.";
      return write({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: messageText }], isError: true } });
    }
  }
  if (message.method.startsWith("notifications/")) return;
  return rpcError(id, -32601, "Method not found.");
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  if (!line.trim()) continue;
  if (Buffer.byteLength(line, "utf8") > 256 * 1024) {
    rpcError(null, -32600, "MCP request exceeds the local message-size limit.");
    continue;
  }
  let message;
  try { message = JSON.parse(line); }
  catch { rpcError(null, -32700, "Parse error."); continue; }
  await dispatch(message);
}
