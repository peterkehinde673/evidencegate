import { createServer } from "node:http";
import { setDefaultResultOrder } from "node:dns";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reviewWork, verifySignalRecord } from "./core.mjs";

setDefaultResultOrder("ipv4first");

const here = fileURLToPath(new URL(".", import.meta.url));
const publicDir = resolve(here, "../public");
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const apiKey = process.env.TELEGRAPH_API_KEY;
const apiBase = (process.env.TELEGRAPH_API_BASE_URL || "https://backend.telegraphprotocol.com").replace(/\/$/, "");
const signalBase = (process.env.TELEGRAPH_SIGNAL_BASE_URL || "https://devnode.telegraphprotocol.com").replace(/\/$/, "");
const minerId = process.env.TELEGRAPH_MINER_ID || "5530";
const maxBodyBytes = 256 * 1024;

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");
if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error("EvidenceGate is local-only and must bind to loopback; public hosting needs authentication first.");
if (!/^\d+$/.test(minerId)) throw new Error("TELEGRAPH_MINER_ID must be a numeric miner ID.");
if (!apiBase.startsWith("https://")) throw new Error("TELEGRAPH_API_BASE_URL must use HTTPS.");
if (!signalBase.startsWith("https://")) throw new Error("TELEGRAPH_SIGNAL_BASE_URL must use HTTPS.");

const mimeTypes = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

function sendJson(response, status, value) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(JSON.stringify(value));
}

function checkLocalOrigin(request) {
  if (!request.headers.origin) return true;
  try {
    const origin = new URL(request.headers.origin);
    const requestHost = request.headers.host;
    return ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) && origin.host === requestHost;
  } catch {
    return false;
  }
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) throw Object.assign(new Error("Request body is too large."), { statusCode: 413 });
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object.");
    return value;
  } catch {
    throw Object.assign(new Error("Request body must be a valid JSON object."), { statusCode: 400 });
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  if (request.method === "GET" && url.pathname === "/api/health") {
    return sendJson(response, 200, {
      ok: true,
      app: "EvidenceGate",
      miner_id: minerId,
      paid_requests_configured: Boolean(apiKey),
      max_requests_per_review: 4
    });
  }
  if (request.method === "POST" && url.pathname === "/api/verify-signals") {
    if (!checkLocalOrigin(request)) return sendJson(response, 403, { error: "EvidenceGate accepts browser requests from this local app only." });
    if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      return sendJson(response, 415, { error: "Send signal hashes as application/json." });
    }
    try {
      const input = await readJson(request);
      if (!Array.isArray(input.signals) || input.signals.length > 4) {
        throw Object.assign(new Error("Submit up to four signal references."), { statusCode: 400 });
      }
      const checks = [];
      for (const item of input.signals) {
        if (!item || typeof item !== "object" || Array.isArray(item) ||
            typeof item.signal_hash !== "string" || typeof item.intent !== "string" ||
            !/^[A-Z0-9_]{1,100}$/.test(item.intent)) {
          throw Object.assign(new Error("Each signal reference needs a hash and canonical intent name."), { statusCode: 400 });
        }
        checks.push({
          signal_hash: item.signal_hash,
          intent: item.intent,
          signal_verification: await verifySignalRecord(
            item.signal_hash,
            item.intent,
            minerId,
            signalBase,
            Object.hasOwn(item, "expected_result") ? item.expected_result : null
          )
        });
      }
      return sendJson(response, 200, { checks });
    } catch (error) {
      const status = error?.statusCode || 500;
      return sendJson(response, status, { error: status === 500 ? "EvidenceGate could not check the signal records." : error.message });
    }
  }
  if (request.method === "POST" && url.pathname === "/api/review") {
    if (!checkLocalOrigin(request)) return sendJson(response, 403, { error: "EvidenceGate accepts browser requests from this local app only." });
    if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      return sendJson(response, 415, { error: "Send the review request as application/json." });
    }
    try {
      const input = await readJson(request);
      const report = await reviewWork(input, { apiKey, apiBase, signalBase, minerId, timeoutMs: 25000 });
      return sendJson(response, 200, report);
    } catch (error) {
      const status = error?.name === "ConfigurationError" ? 503 : error?.name === "ReviewInputError" ? 400 : error?.statusCode || 500;
      const message = status === 500 ? "EvidenceGate could not process the review request." : error.message;
      return sendJson(response, status, { error: message });
    }
  }
  if (request.method === "GET" && ["/", "/index.html", "/app.js", "/styles.css"].includes(url.pathname)) {
    const fileName = url.pathname === "/" || url.pathname === "/index.html" ? "index.html" : url.pathname.slice(1);
    try {
      const body = await readFile(resolve(publicDir, fileName));
      response.writeHead(200, {
        "content-type": mimeTypes[extname(fileName)] || "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
      });
      return response.end(body);
    } catch {
      return sendJson(response, 404, { error: "Not found." });
    }
  }
  return sendJson(response, 404, { error: "Not found." });
});

server.listen(port, host, () => {
  console.log(`EvidenceGate listening at http://${host}:${port}`);
  if (!apiKey) console.log("Paid reviews are disabled until TELEGRAPH_API_KEY is configured.");
});
