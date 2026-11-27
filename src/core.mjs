import { isIP } from "node:net";

export const MAX_REQUESTS_PER_REVIEW = 4;

export const MISSION_LABELS = Object.freeze({
  agent_verification: "Discord opportunity #03 · Independent agent work verification",
  enterprise_decision: "Discord opportunity #01 · Enterprise decision assurance",
  marketplace_job: "Discord opportunity #08 · Agent commerce delivery review",
  creative_quality: "Discord opportunity #05 · Creative asset evidence review"
});

const CHECK_NAMES = new Set([
  "fact_check",
  "web_search",
  "security_review",
  "content_verification",
  "media_verification"
]);

function fail(message) {
  const error = new Error(message);
  error.name = "ReviewInputError";
  return error;
}

function text(value, name, maxLength, required = false) {
  if (typeof value !== "string") {
    if (required) throw fail(`${name} is required.`);
    return "";
  }
  const normalized = value.trim();
  if (required && !normalized) throw fail(`${name} is required.`);
  if (normalized.length > maxLength) throw fail(`${name} must be ${maxLength} characters or fewer.`);
  return normalized;
}

function lines(value, name, maxItems, maxLength) {
  if (value == null || value === "") return [];
  const input = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\r?\n/) : null;
  if (!input) throw fail(`${name} must be a list of lines.`);
  const result = input.map(item => {
    if (typeof item !== "string") throw fail(`${name} entries must be text.`);
    if (item.trim().length > maxLength) throw fail(`Each ${name} entry must be ${maxLength} characters or fewer.`);
    return item.trim();
  }).filter(Boolean);
  if (result.length > maxItems) throw fail(`${name} supports at most ${maxItems} entries.`);
  return result;
}

function isPrivateIp(hostname) {
  const kind = isIP(hostname);
  if (kind === 4) {
    const [a, b] = hostname.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && hostname.split(".")[2] === "0") ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (kind === 6) {
    const normalized = hostname.toLowerCase();
    const firstGroup = Number.parseInt(normalized.split(":")[0] || "0", 16);
    return normalized === "::" || normalized === "::1" || normalized.startsWith("::ffff:") ||
      (firstGroup & 0xfe00) === 0xfc00 || (firstGroup & 0xffc0) === 0xfe80 ||
      (firstGroup & 0xff00) === 0xff00;
  }
  return false;
}

function publicHttpsUrl(value, label) {
  const raw = text(value, label, 2048, true);
  let parsed;
  try { parsed = new URL(raw); } catch { throw fail(`${label} must be a valid public HTTPS URL.`); }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || host === "localhost" ||
      host.endsWith(".localhost") || host.endsWith(".local") || isPrivateIp(host)) {
    throw fail(`${label} must use HTTPS, must not embed credentials, and must not target an obvious local host or IP.`);
  }
  return parsed.toString();
}

function planCalls(input) {
  const mission = input.mission;
  if (!Object.hasOwn(MISSION_LABELS, mission)) throw fail("Choose one of the available review workflows.");
  const taskBrief = text(input.taskBrief ?? input.task_brief, "Task brief", 8000, true);
  const deliverable = text(input.deliverable, "Agent result or deliverable", 12000, true);
  const reference = text(input.reference ?? input.case_reference, "Case or job reference", 200);
  const criteria = lines(input.criteria ?? input.acceptance_criteria, "acceptance criteria", 10, 240);
  const claims = lines(input.claims ?? input.claims_to_verify, "claims to verify", 3, 500);
  const selected = input.checks;
  if (!Array.isArray(selected) || selected.length === 0) throw fail("Select at least one Telegraph check.");
  if (selected.some(check => typeof check !== "string" || !CHECK_NAMES.has(check))) {
    throw fail("A selected check is not supported by this version of EvidenceGate.");
  }
  if (new Set(selected).size !== selected.length) throw fail("Each check can only be selected once.");
  if (mission === "enterprise_decision" && !selected.some(check => ["fact_check", "web_search"].includes(check))) {
    throw fail("Enterprise decision reviews need a Fact Check or Evidence Search request.");
  }
  if (mission === "creative_quality" && !selected.includes("media_verification")) {
    throw fail("Creative asset reviews need an image or video verification request.");
  }

  const calls = [];
  if (selected.includes("fact_check")) {
    if (!claims.length) throw fail("Add at least one specific, testable claim for Fact Check.");
    for (const claim of claims) calls.push({ intent: "FACT_CHECK_GENERAL", params: { claim }, title: `Fact check: ${claim}` });
  }
  if (selected.includes("web_search")) {
    const query = text(input.researchQuestion ?? input.research_question, "Research question", 1000, true);
    calls.push({ intent: "WEB_SEARCH_GENERAL", params: { query }, title: "Evidence search" });
  }
  if (selected.includes("security_review")) {
    const target = text(input.securityTarget ?? input.security_target, "Code or configuration to review", 12000, true);
    calls.push({ intent: "SECURITY_REVIEW_GENERAL", params: { target }, title: "Security review" });
  }
  if (selected.includes("content_verification")) {
    const content = text(input.verificationContent ?? input.verification_content, "Content to verify", 8000, true);
    calls.push({ intent: "CONTENT_VERIFICATION_GENERAL", params: { content }, title: "Content verification" });
  }
  if (selected.includes("media_verification")) {
    const kind = input.assetKind ?? input.asset_kind;
    if (kind === "image") {
      const imageUrl = publicHttpsUrl(input.assetUrl ?? input.asset_url, "Image URL");
      calls.push({ intent: "IMAGE_VERIFICATION_GENERAL", params: { image_url: imageUrl }, title: "Image verification" });
    } else if (kind === "video") {
      const videoUrl = publicHttpsUrl(input.assetUrl ?? input.asset_url, "Video URL");
      calls.push({ intent: "VIDEO_VERIFICATION_GENERAL", params: { video_url: videoUrl }, title: "Video verification" });
    } else {
      throw fail("Choose whether the asset URL is an image or video.");
    }
  }
  if (calls.length > MAX_REQUESTS_PER_REVIEW) {
    throw fail(`This review would make ${calls.length} paid requests. Reduce it to ${MAX_REQUESTS_PER_REVIEW} or fewer.`);
  }
  return { mission, taskBrief, deliverable, reference, criteria, calls };
}

function criterionCoverage(criteria, deliverable) {
  const normalized = deliverable.toLocaleLowerCase();
  return criteria.map(criterion => ({
    criterion,
    text_presence: normalized.includes(criterion.toLocaleLowerCase()) ? "present_in_deliverable" : "not_found_in_deliverable"
  }));
}

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function firstValue(...values) {
  return values.find(value => value !== undefined && value !== null) ?? null;
}

function assessFactCheckResult(result) {
  const outer = asRecord(result);
  const nested = asRecord(outer.answer);
  const value = Object.keys(nested).length ? nested : outer;
  const verdict = value.verdict;
  const sources = Array.isArray(value.sources) ? value.sources.filter(Boolean) : [];
  const reasoning = typeof value.reasoning === "string" ? value.reasoning.trim() : "";
  const allowedVerdicts = new Set(["True", "Mostly True", "Mixed", "Misleading", "Mostly False", "False", "Unverified"]);
  const notes = [];
  if (typeof verdict !== "string" || !allowedVerdicts.has(verdict)) notes.push("No recognized Fact Check verdict was returned.");
  if (!reasoning) notes.push("No reasoning text was returned.");
  if (!sources.length) notes.push("No non-empty source entries were returned.");
  if (verdict === "Unverified" || !sources.length) {
    return { status: "insufficient_evidence", notes };
  }
  if (typeof verdict !== "string" || !allowedVerdicts.has(verdict) || !reasoning) {
    return { status: "response_incomplete", notes };
  }
  return {
    status: "evidence_attached_for_human_review",
    notes: ["The response included a verdict, reasoning, and source entries. EvidenceGate does not independently validate those sources."]
  };
}

function assessWebSearchResult(result) {
  const outer = asRecord(result);
  const nested = asRecord(outer.answer);
  const answer = typeof outer.answer === "string"
    ? outer.answer.trim()
    : typeof nested.answer === "string"
      ? nested.answer.trim()
      : "";
  const sources = Array.isArray(outer.sources)
    ? outer.sources.filter(Boolean)
    : Array.isArray(nested.sources)
      ? nested.sources.filter(Boolean)
      : [];
  const notes = [];
  if (!answer) notes.push("No search answer text was returned.");
  if (!sources.length) notes.push("No non-empty source entries were returned.");
  if (!sources.length) return { status: "insufficient_evidence", notes };
  if (!answer) return { status: "response_incomplete", notes };
  return {
    status: "evidence_attached_for_human_review",
    notes: ["Search answer and source entries were returned. EvidenceGate does not verify source accuracy or reachability."]
  };
}

function safeMessage(responseBody, status, secret) {
  const record = asRecord(responseBody);
  let message = String(record.message ?? record.error ?? record.detail ?? `Telegraph returned HTTP ${status}.`);
  if (secret) message = message.replaceAll(secret, "[redacted]");
  return message.replace(/[\r\n\t]+/g, " ").slice(0, 500);
}

function redactSecret(value, secret) {
  if (!secret) return value;
  if (typeof value === "string") return value.replaceAll(secret, "[redacted]");
  if (Array.isArray(value)) return value.map(item => redactSecret(item, secret));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactSecret(item, secret)]));
  }
  return value;
}

function diagnosticText(value, secret) {
  if (value == null) return null;
  let textValue = String(value);
  if (secret) textValue = textValue.replaceAll(secret, "[redacted]");
  return textValue
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/(authorization\s*[:=]\s*bearer\s+|bearer\s+)[^\s,;"']+/gi, "$1[redacted]")
    .replace(/([?&](?:api[_-]?key|token|signature|authorization)=)[^&#\s]*/gi, "$1[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 1000);
}

function requestDiagnostics(endpoint, secret, response = null, error = null) {
  let requestUrl;
  try {
    const parsed = new URL(endpoint);
    parsed.username = "";
    parsed.password = "";
    parsed.hash = "";
    const query = [...parsed.searchParams.keys()]
      .map(key => `${encodeURIComponent(key)}=[redacted]`)
      .join("&");
    parsed.search = "";
    requestUrl = `${parsed.origin}${parsed.pathname}${query ? `?${query}` : ""}`;
  } catch {
    requestUrl = endpoint;
  }

  const cause = error?.cause;
  const exception = error ? {
    name: diagnosticText(error.name, secret),
    message: diagnosticText(error.message, secret),
    cause_name: diagnosticText(cause?.name, secret),
    cause_message: diagnosticText(cause?.message, secret),
    cause_code: diagnosticText(cause?.code, secret),
    cause_syscall: diagnosticText(cause?.syscall, secret),
    cause_hostname: diagnosticText(cause?.hostname, secret),
    cause_address: diagnosticText(cause?.address, secret),
    cause_port: Number.isInteger(cause?.port) ? cause.port : null
  } : null;

  return {
    request_url: diagnosticText(requestUrl, secret),
    http_status: Number.isInteger(response?.status) ? response.status : null,
    cf_ray: diagnosticText(response?.headers?.get?.("cf-ray"), secret),
    request_id: diagnosticText(
      response?.headers?.get?.("x-request-id") ??
      response?.headers?.get?.("request-id") ??
      response?.headers?.get?.("x-correlation-id"),
      secret
    ),
    exception
  };
}

async function readBoundedText(response, maxBytes = 256 * 1024) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Telegraph response exceeded the EvidenceGate response-size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function comparableResult(value, field = "") {
  // Engine receipts sometimes serialize an empty evidence list as null while
  // the signal record stores the same no-evidence result as [].
  if ((field === "sources" || field === "evidence") && (value == null || (Array.isArray(value) && value.length === 0))) {
    return [];
  }
  if (Array.isArray(value)) return value.map(item => comparableResult(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, comparableResult(item, key)]));
  }
  return value;
}

export async function verifySignalRecord(
  signalHash,
  expectedIntent,
  expectedMiner,
  baseUrl = "https://devnode.telegraphprotocol.com",
  expectedResult = null
) {
  const hash = typeof signalHash === "string" ? signalHash : "";
  if (!/^0x[a-f0-9]{64}$/i.test(hash)) return { status: "invalid_signal_hash" };

  const endpoint = `${baseUrl.replace(/\/$/, "")}/engine/v1/signal/${encodeURIComponent(hash)}`;
  let response;
  try {
    response = await fetch(endpoint, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      redirect: "manual"
    });
  } catch (error) {
    return {
      status: "lookup_unavailable",
      http_status: null,
      error_name: typeof error?.name === "string" ? error.name.slice(0, 80) : "Error"
    };
  }

  if (!response.ok) {
    return {
      status: response.status === 404 ? "not_found" : "lookup_unavailable",
      http_status: response.status
    };
  }

  let record;
  try {
    const raw = await readBoundedText(response, 128 * 1024);
    record = raw ? JSON.parse(raw) : null;
  } catch (error) {
    return {
      status: "invalid_record",
      http_status: response.status,
      error_name: typeof error?.name === "string" ? error.name.slice(0, 80) : "Error"
    };
  }

  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { status: "invalid_record", http_status: response.status };
  }
  const signal = asRecord(record.signal);
  const payload = asRecord(record.payload);
  const verification = asRecord(record.verification);
  const recordedResponse = asRecord(payload.response);
  const returnedHash = firstValue(record.signal_hash, signal.signal_hash);
  if (typeof returnedHash !== "string" || returnedHash.toLowerCase() !== hash.toLowerCase()) {
    return { status: "hash_mismatch", http_status: response.status, hash_matches: false };
  }

  const recordedIntent = firstValue(payload.intent_id, signal.intent_id, record.intent_id);
  const recordedMiner = firstValue(payload.subnet_id, signal.subnet_id, record.subnet_id);
  const recordedResult = firstValue(recordedResponse.answer, recordedResponse.result, payload.response);
  const recordedEvidence = (Array.isArray(recordedResponse.evidence) ? recordedResponse.evidence : [])
    .slice(0, 8)
    .map(entry => {
      const item = asRecord(entry);
      let url = null;
      if (typeof item.url === "string") {
        try { url = publicHttpsUrl(item.url, "Evidence source URL"); } catch { /* Ignore non-public links in recorded metadata. */ }
      }
      return {
        title: typeof item.title === "string" ? item.title.slice(0, 240) : "",
        excerpt: typeof item.excerpt === "string" ? item.excerpt.slice(0, 300) : "",
        published_at: typeof item.published_at === "string" ? item.published_at.slice(0, 80) : "",
        url
      };
    })
    .filter(item => item.title || item.excerpt || item.url);
  const intentMatches = String(recordedIntent ?? "") === String(expectedIntent);
  const minerMatches = String(recordedMiner ?? "") === String(expectedMiner);
  const nodeVerified = verification.verified === true;
  const resultMatches = expectedResult == null || recordedResult == null
    ? null
    : stableJson(comparableResult(expectedResult)) === stableJson(comparableResult(recordedResult));

  return {
    status: !intentMatches || !minerMatches
      ? "metadata_mismatch"
      : resultMatches === false
        ? "receipt_result_mismatch"
        : nodeVerified ? "node_verified" : "node_check_failed",
    http_status: response.status,
    hash_matches: true,
    intent_matches: intentMatches,
    miner_matches: minerMatches,
    receipt_result_matches: resultMatches,
    recorded_evidence: recordedEvidence,
    algorithm: typeof verification.algorithm === "string" ? verification.algorithm : null,
    node_verified: nodeVerified,
    retrieved_at: new Date().toISOString()
  };
}

async function runOne(call, config) {
  const startedAt = Date.now();
  const endpoint = `${config.apiBase.replace(/\/$/, "")}/engine/ask/${encodeURIComponent(config.minerId)}`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({ intent: call.intent, params: call.params }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 25000),
      redirect: "manual"
    });
  } catch (error) {
    const timeout = error?.name === "TimeoutError" || error?.name === "AbortError";
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, null, error),
      error: timeout
        ? "Timed out. The remote request may still have been processed; EvidenceGate will not retry it automatically."
        : "Could not reach Telegraph. EvidenceGate will not retry automatically."
    };
  }

  let raw;
  try {
    raw = await readBoundedText(response);
  } catch (error) {
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response, error),
      error: "Telegraph's response exceeded the local size limit or could not be read. The request may still have been processed; EvidenceGate will not retry it."
    };
  }
  let wire;
  try { wire = raw ? JSON.parse(raw) : null; }
  catch (error) {
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response, error),
      error: "Telegraph returned a non-JSON response; no usable result was recorded."
    };
  }
  if (!wire || typeof wire !== "object" || Array.isArray(wire)) {
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response),
      error: "Telegraph returned no usable JSON result."
    };
  }
  const envelope = asRecord(wire);
  const receipt = asRecord(envelope.receipt);
  const returned = asRecord(envelope.result);
  const resultBody = envelope.result && typeof envelope.result === "object" && !Array.isArray(envelope.result)
    ? returned
    : envelope;
  if (!response.ok) {
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response),
      error: safeMessage(envelope, response.status, config.apiKey)
    };
  }

  const minerId = firstValue(resultBody.miner_id, resultBody.minerId, receipt.miner_id, receipt.minerId, envelope.miner_id, envelope.minerId);
  if (minerId != null && String(minerId) !== String(config.minerId)) {
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response),
      error: `The Engine returned Miner ${String(minerId)}; EvidenceGate targeted Miner ${config.minerId}.`
    };
  }
  const result = firstValue(resultBody.result, resultBody.answer, envelope.result, envelope.answer);
  if (result === null) {
    return {
      intent: call.intent,
      title: call.title,
      status: "unavailable",
      elapsed_ms: Date.now() - startedAt,
      request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response),
      error: "Telegraph returned no recognized result field; no answer was accepted as evidence."
    };
  }
  const signalHash = firstValue(resultBody.signal_hash, resultBody.signalHash, receipt.signal_hash, receipt.signalHash, envelope.signal_hash, envelope.signalHash);
  const paidElapsedMs = Date.now() - startedAt;
  const signalVerification = typeof signalHash === "string"
    ? await verifySignalRecord(signalHash, call.intent, config.minerId, config.signalBase || "https://devnode.telegraphprotocol.com", result)
    : null;
  return {
    intent: call.intent,
    title: call.title,
    status: "returned_for_review",
    elapsed_ms: paidElapsedMs,
    request_diagnostics: requestDiagnostics(endpoint, config.apiKey, response),
    miner_id: minerId,
    result: redactSecret(result, config.apiKey),
    served_by: firstValue(resultBody.served_by, resultBody.servedBy, receipt.served_by, envelope.served_by),
    scorer_class: firstValue(resultBody.scorer_class, resultBody.scorerClass, receipt.scorer_class, envelope.scorer_class),
    response_assessment: call.intent === "FACT_CHECK_GENERAL"
      ? assessFactCheckResult(result)
      : call.intent === "WEB_SEARCH_GENERAL"
        ? assessWebSearchResult(result)
        : null,
    cost_usd: firstValue(resultBody.cost_usd, resultBody.costUsd, receipt.cost_usd, receipt.costUsd, envelope.cost_usd, envelope.costUsd),
    signal_hash: signalHash,
    ...(signalVerification ? { signal_verification: signalVerification } : {}),
    result_shape: firstValue(resultBody.result_shape, resultBody.resultShape, receipt.result_shape, envelope.result_shape)
  };
}

export async function reviewWork(input, config) {
  const plan = planCalls(input);
  if (input.confirmPaidRequests !== true && input.confirm_paid_requests !== true) {
    throw fail("Confirm that you understand this action sends paid requests to Telegraph.");
  }
  if (!config?.apiKey) {
    const error = new Error("TELEGRAPH_API_KEY is not configured. No request was sent.");
    error.name = "ConfigurationError";
    throw error;
  }

  const calls = [];
  for (const call of plan.calls) calls.push(await runOne(call, config));
  const unavailable = calls.filter(call => call.status !== "returned_for_review").length;
  const insufficientEvidence = calls.some(call => ["insufficient_evidence", "response_incomplete"].includes(call.response_assessment?.status));
  const costs = calls.map(call => {
    if (typeof call.cost_usd === "number") return call.cost_usd;
    if (typeof call.cost_usd === "string" && call.cost_usd.trim()) return Number(call.cost_usd);
    return Number.NaN;
  });
  const totalCost = costs.length && costs.every(Number.isFinite)
    ? Number(costs.reduce((sum, cost) => sum + cost, 0).toFixed(6))
    : null;
  return {
    application: "EvidenceGate",
    generated_at: new Date().toISOString(),
    mission: plan.mission,
    mission_label: MISSION_LABELS[plan.mission],
    case_reference: plan.reference || null,
    miner_id: config.minerId,
    review_status: unavailable
      ? "PARTIAL_RESULTS_REVIEW_REQUIRED"
      : insufficientEvidence
        ? "INSUFFICIENT_EVIDENCE_REVIEW_REQUIRED"
        : "HUMAN_REVIEW_REQUIRED",
    interpretation: "EvidenceGate does not declare a task passed or a payment approved. Read each returned result and verify the evidence before deciding.",
    acceptance_criteria_text_presence: criterionCoverage(plan.criteria, plan.deliverable),
    requests_sent: calls.length,
    request_limit: MAX_REQUESTS_PER_REVIEW,
    total_cost_usd: totalCost,
    total_cost_source: totalCost === null ? "Unavailable" : "sum of Engine-reported costs",
    calls
  };
}

export function validateReviewInput(input) {
  return planCalls(input);
}
