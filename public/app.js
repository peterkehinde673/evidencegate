const form = document.querySelector("#review-form");
const mission = document.querySelector("#mission");
const missionHint = document.querySelector("#mission-hint");
const checks = [...document.querySelectorAll('input[name="checks"]')];
const errorBox = document.querySelector("#form-error");
const submitButton = document.querySelector("#submit-button");
const resultsSection = document.querySelector("#results");
let latestReport = null;
let latestInput = null;
let latestClaim = null;
let latestReviewId = null;
let latestAcpImport = null;
const reviewLibraryKey = "evidencegate.review-library.v1";
const reviewLibraryMaxEntries = 8;
const reviewLibraryMaxEntryChars = 300_000;
const reviewLibraryMaxChars = 1_800_000;
const reviewerConclusions = new Set(["not_assessed", "supports", "mixed", "contradicts", "insufficient_evidence", "inconclusive"]);
const reviewerConclusionLabels = {
  not_assessed: "Not assessed",
  supports: "Supports the claim or delivery",
  mixed: "Mixed evidence",
  contradicts: "Contradicts the claim or delivery",
  insufficient_evidence: "Insufficient evidence",
  inconclusive: "Inconclusive / needs more review"
};
const criterionAssessmentLabels = {
  not_assessed: "Not assessed",
  meets: "Meets",
  partially_meets: "Partially meets",
  does_not_meet: "Does not meet",
  unable_to_verify: "Unable to verify"
};
const criterionAssessmentStatuses = new Set(Object.keys(criterionAssessmentLabels));

const hints = {
  agent_verification: "Check a task result and see what is present, missing, or still needs a person to verify.",
  enterprise_decision: "Review a supplier, counterparty, or decision brief using source searches and specific claim checks.",
  marketplace_job: "Review a job brief and delivery before deciding whether it meets the agreement. EvidenceGate never approves escrow.",
  creative_quality: "Check a public image or video URL and review what the selected Telegraph asset check reports."
};
const suggestedChecks = {
  agent_verification: ["fact_check", "web_search"],
  enterprise_decision: ["fact_check", "web_search"],
  marketplace_job: ["fact_check", "web_search"],
  creative_quality: ["media_verification"]
};

function checkedNames() { return checks.filter(item => item.checked).map(item => item.value); }
function nonEmptyLines(value) { return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean); }
function plannedRequestCount() {
  const selected = checkedNames();
  return (selected.includes("fact_check") ? nonEmptyLines(document.querySelector("#claims").value).length : 0) +
    Number(selected.includes("web_search")) + Number(selected.includes("security_review")) +
    Number(selected.includes("content_verification")) + Number(selected.includes("media_verification"));
}

function updateFormState() {
  for (const check of checks) {
    const panel = document.querySelector(`[data-check="${check.value}"]`);
    panel.hidden = !check.checked;
  }
  missionHint.textContent = hints[mission.value];
  const count = plannedRequestCount();
  submitButton.querySelector("span:first-child").textContent = count ? `Run ${count} selected request${count === 1 ? "" : "s"}` : "Choose checks to continue";
  submitButton.disabled = count === 0 || count > 4;
  if (count > 4) showError("A review is limited to four paid requests. Remove one or more checks.");
  else if (errorBox.textContent.includes("limited to four")) showError("");
}

function showError(message) {
  errorBox.hidden = !message;
  errorBox.textContent = message;
}

function readForm() {
  return {
    mission: mission.value,
    taskBrief: document.querySelector("#task-brief").value,
    reference: document.querySelector("#case-reference").value,
    deliverable: document.querySelector("#deliverable").value,
    criteria: document.querySelector("#criteria").value,
    claims: document.querySelector("#claims").value,
    researchQuestion: document.querySelector("#research-question").value,
    securityTarget: document.querySelector("#security-target").value,
    verificationContent: document.querySelector("#verification-content").value,
    assetKind: document.querySelector("#asset-kind").value,
    assetUrl: document.querySelector("#asset-url").value,
    checks: checkedNames(),
    confirmPaidRequests: document.querySelector("#paid-consent").checked
  };
}

function appendText(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

function evidenceLinks(value) {
  const links = new Map();
  const visit = (node, depth = 0) => {
    if (depth > 5 || links.size >= 20) return;
    if (typeof node === "string") {
      try {
        const url = new URL(node);
        if (["http:", "https:"].includes(url.protocol)) links.set(url.href, url.hostname);
      } catch { /* Ignore text that is not a source URL. */ }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (!node || typeof node !== "object") return;
    const rawUrl = node.url ?? node.source_url ?? node.sourceUrl ?? node.uri;
    if (typeof rawUrl === "string") {
      try {
        const url = new URL(rawUrl);
        if (["http:", "https:"].includes(url.protocol)) {
          const title = typeof node.title === "string" ? node.title : typeof node.source === "string" ? node.source : url.hostname;
          links.set(url.href, title.slice(0, 180));
        }
      } catch { /* Ignore unparseable or unsafe evidence links. */ }
    }
    for (const child of Object.values(node)) visit(child, depth + 1);
  };
  visit(value);
  return [...links.entries()];
}

function assessImportedFactCheck(result) {
  const value = result && typeof result === "object" && !Array.isArray(result) ? result : {};
  const verdict = value.verdict;
  const sources = Array.isArray(value.sources) ? value.sources.filter(Boolean) : [];
  const reasoning = typeof value.reasoning === "string" ? value.reasoning.trim() : "";
  const allowed = ["True", "Mostly True", "Mixed", "Misleading", "Mostly False", "False", "Unverified"];
  const notes = [];
  if (typeof verdict !== "string" || !allowed.includes(verdict)) notes.push("No recognized Fact Check verdict was returned.");
  if (!reasoning) notes.push("No reasoning text was returned.");
  if (!sources.length) notes.push("No non-empty source entries were returned.");
  if (verdict === "Unverified" || sources.length === 0) return { status: "insufficient_evidence", notes };
  if (!allowed.includes(verdict) || !reasoning) return { status: "response_incomplete", notes };
  return { status: "evidence_attached_for_human_review", notes: ["The response includes evidence fields; EvidenceGate does not independently validate the sources."] };
}

function assessImportedWebSearch(result) {
  const value = result && typeof result === "object" && !Array.isArray(result) ? result : {};
  const nested = value.answer && typeof value.answer === "object" && !Array.isArray(value.answer) ? value.answer : {};
  const answer = typeof value.answer === "string" ? value.answer.trim() : typeof nested.answer === "string" ? nested.answer.trim() : "";
  const sources = Array.isArray(value.sources) ? value.sources.filter(Boolean) : Array.isArray(nested.sources) ? nested.sources.filter(Boolean) : [];
  const notes = [];
  if (!answer) notes.push("No search answer text was returned.");
  if (!sources.length) notes.push("No non-empty source entries were returned.");
  if (!sources.length) return { status: "insufficient_evidence", notes };
  if (!answer) return { status: "response_incomplete", notes };
  return { status: "evidence_attached_for_human_review", notes: ["Search answer and source entries were returned; EvidenceGate does not verify source accuracy or reachability."] };
}

function inputFromReceipt(report) {
  const context = report.local_context;
  if (!context || typeof context !== "object") return null;
  const checks = context.check_inputs || {};
  const asLines = value => Array.isArray(value) ? value.join("\n") : "";
  return {
    taskBrief: typeof context.task_brief === "string" ? context.task_brief : "",
    reference: typeof context.case_reference === "string" ? context.case_reference : "",
    deliverable: typeof context.deliverable === "string" ? context.deliverable : "",
    criteria: asLines(context.acceptance_criteria),
    claims: asLines(checks.claims),
    researchQuestion: typeof checks.research_question === "string" ? checks.research_question : "",
    securityTarget: typeof checks.security_target === "string" ? checks.security_target : "",
    verificationContent: typeof checks.verification_content === "string" ? checks.verification_content : "",
    assetKind: typeof checks.asset_kind === "string" ? checks.asset_kind : "image",
    assetUrl: typeof checks.asset_url === "string" ? checks.asset_url : "",
    checks: Array.isArray(context.selected_checks) ? context.selected_checks : []
  };
}

function formatAcpContent(content) {
  try { return JSON.stringify(JSON.parse(content), null, 2); }
  catch { return content; }
}

function parseAcpJobHistory(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("That file is not an ACP job-history JSON object.");
  if (value.error) throw new Error(`ACP CLI returned an error: ${String(value.error).slice(0, 300)}`);
  if (value.protocol !== "v2" || value.legacy === true) throw new Error("EvidenceGate imports current Virtuals ACP v2 job history only. Run `acp job history --job-id <id> --chain-id <chain> --json`.");
  const jobId = String(value.jobId ?? "").trim();
  const chainId = Number(value.chainId);
  if (!jobId || jobId.length > 120 || !Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("The ACP export needs a jobId and a positive chainId.");
  const allowedStatuses = new Set(["open", "budget_set", "funded", "submitted", "completed", "rejected", "expired"]);
  const status = typeof value.status === "string" ? value.status.toLowerCase() : "";
  if (!allowedStatuses.has(status)) throw new Error("The ACP export has an unrecognized v2 job status.");
  if (!Array.isArray(value.entries) || value.entries.length > 2000) throw new Error("The ACP export must include at most 2,000 job-history entries.");
  const entries = value.entries;
  for (const entry of entries) {
    const validSystem = entry && entry.kind === "system" && entry.event && typeof entry.event.type === "string";
    const validMessage = entry && entry.kind === "message" && typeof entry.contentType === "string" && typeof entry.content === "string";
    if (!validSystem && !validMessage) throw new Error("The ACP export contains an entry outside the documented v2 system/message format.");
    if (validMessage && entry.content.length > 500_000) throw new Error("An ACP message is too large to import safely.");
  }
  const requirementMessages = entries.filter(entry => entry.kind === "message" && entry.contentType === "requirement");
  const deliverableMessages = entries.filter(entry => entry.kind === "message" && entry.contentType === "deliverable");
  const requirement = requirementMessages[0]?.content || "";
  const deliverable = deliverableMessages.at(-1)?.content || "";
  const requirementText = requirement
    ? `Requirements from the ACP requirement message:\n${formatAcpContent(requirement)}`
    : "No ACP requirement message was found in the imported history. Add the task brief manually before requesting any paid checks.";
  const taskBrief = [
    `Virtuals ACP v2 job ${jobId} on chain ${chainId}.`,
    `Job status in the imported CLI output: ${status}.`,
    requirementText
  ].join("\n\n");
  if (taskBrief.length > 8000) throw new Error("The imported requirements exceed EvidenceGate's 8,000-character task-brief field. No content was truncated.");
  if (deliverable.length > 12_000) throw new Error("The imported deliverable exceeds EvidenceGate's 12,000-character field. No content was truncated; load a shorter review excerpt.");
  return {
    metadata: {
      source: "Virtuals ACP CLI job history",
      protocol: "v2",
      job_id: jobId,
      chain_id: chainId,
      status,
      entry_count: entries.length,
      requirement_message_count: requirementMessages.length,
      deliverable_message_count: deliverableMessages.length,
      imported_at: new Date().toISOString(),
      provenance: "Loaded from user-selected CLI JSON; not independently authenticated by EvidenceGate"
    },
    taskBrief,
    deliverable
  };
}

function normalizeReceipt(receipt) {
  if (!receipt || receipt.application !== "EvidenceGate" || !Array.isArray(receipt.calls) || receipt.calls.length > 4) {
    throw new Error("That file is not a valid EvidenceGate review receipt.");
  }
  const calls = receipt.calls.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.intent !== "string") {
      throw new Error("The receipt contains a malformed call record.");
    }
    const status = ["returned_for_review", "unavailable"].includes(item.status) ? item.status : "unavailable";
    const normalized = {
      ...item,
      title: typeof item.title === "string" ? item.title : item.intent,
      status,
      result: item.result ?? null
    };
    if (item.intent === "FACT_CHECK_GENERAL") normalized.response_assessment = assessImportedFactCheck(normalized.result);
    if (item.intent === "WEB_SEARCH_GENERAL") normalized.response_assessment = assessImportedWebSearch(normalized.result);
    return normalized;
  });
  const unavailable = calls.some(item => item.status === "unavailable");
  const insufficient = calls.some(item => ["insufficient_evidence", "response_incomplete"].includes(item.response_assessment?.status));
  const parsedDate = typeof receipt.generated_at === "string" && Number.isFinite(Date.parse(receipt.generated_at))
    ? receipt.generated_at
    : "Unavailable";
  return {
    ...receipt,
    generated_at: parsedDate,
    mission_label: typeof receipt.mission_label === "string" ? receipt.mission_label : "Review workflow not recorded",
    miner_id: String(receipt.miner_id ?? "Unavailable"),
    requests_sent: Number.isSafeInteger(receipt.requests_sent) ? receipt.requests_sent : calls.length,
    total_cost_usd: typeof receipt.total_cost_usd === "number" && Number.isFinite(receipt.total_cost_usd) ? receipt.total_cost_usd : null,
    acceptance_criteria_text_presence: Array.isArray(receipt.acceptance_criteria_text_presence) ? receipt.acceptance_criteria_text_presence : [],
    review_status: unavailable
      ? "PARTIAL_RESULTS_REVIEW_REQUIRED"
      : insufficient
        ? "INSUFFICIENT_EVIDENCE_REVIEW_REQUIRED"
        : "HUMAN_REVIEW_REQUIRED",
    reviewer_assessment: normalizeReviewerAssessment(receipt.reviewer_assessment),
    calls
  };
}

function normalizeReviewerAssessment(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const conclusion = reviewerConclusions.has(value.conclusion) ? value.conclusion : "not_assessed";
  const rationale = typeof value.rationale === "string" ? value.rationale.slice(0, 3000) : "";
  const assessedAt = typeof value.assessed_at === "string" && Number.isFinite(Date.parse(value.assessed_at))
    ? value.assessed_at
    : null;
  if (conclusion === "not_assessed" && !rationale.trim()) return null;
  return { conclusion, rationale, assessed_at: assessedAt };
}

function normalizeCriterionAssessments(value, criteria) {
  const saved = Array.isArray(value) ? value : [];
  return criteria.map(item => {
    const previous = saved.find(entry => entry && typeof entry === "object" && entry.criterion === item.criterion);
    return {
      criterion: item.criterion,
      status: criterionAssessmentStatuses.has(previous?.status) ? previous.status : "not_assessed",
      notes: typeof previous?.notes === "string" ? previous.notes.slice(0, 1000) : ""
    };
  });
}

function safeReviewAssetUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    const ipLiteral = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
    if (url.protocol !== "https:" || url.username || url.password || !host || ipLiteral ||
        host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return null;
    return url.href;
  } catch {
    return null;
  }
}

function fileTimestamp(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().replaceAll(":", "-") : "receipt";
}

function readReviewLibrary() {
  const value = localStorage.getItem(reviewLibraryKey);
  if (!value) return [];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error("The saved review library is unreadable. Remove it and save reviews again.");
  return parsed.filter(entry => entry && typeof entry.id === "string" && entry.report?.application === "EvidenceGate");
}

function renderReviewLibrary() {
  const list = document.querySelector("#saved-review-list");
  const status = document.querySelector("#review-library-status");
  const clearButton = document.querySelector("#clear-review-library");
  list.replaceChildren();
  try {
    const entries = readReviewLibrary();
    clearButton.disabled = entries.length === 0;
    status.textContent = entries.length ? `${entries.length} saved review${entries.length === 1 ? "" : "s"} · stored on this device` : "No reviews saved.";
    for (const entry of entries) {
      const card = document.createElement("article");
      card.className = "saved-review-card";
      const info = document.createElement("div");
      const report = entry.report;
      const caseReference = report.case_reference ? ` · ${report.case_reference}` : "";
      appendText(info, "strong", "", `${report.mission_label || "EvidenceGate review"}${caseReference}`);
      const generated = Number.isFinite(Date.parse(report.generated_at)) ? new Date(report.generated_at).toLocaleString() : "time unavailable";
      const saved = Number.isFinite(Date.parse(entry.saved_at)) ? new Date(entry.saved_at).toLocaleDateString() : "saved date unavailable";
      appendText(info, "small", "", `${generated} · ${report.calls?.length || 0} check(s) · saved ${saved}`);
      const actions = document.createElement("div");
      actions.className = "saved-review-actions";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "text-button";
      open.textContent = "Open";
      open.addEventListener("click", () => {
        try {
          const normalized = normalizeReceipt(structuredClone(entry.report));
          renderReport(normalized, inputFromReceipt(normalized), entry.id);
          resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
          document.querySelector("#local-save-status").hidden = true;
        } catch (error) {
          status.textContent = error.message || "This saved review could not be opened.";
        }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-button danger";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => {
        if (!window.confirm("Delete this saved review from this browser?")) return;
        try {
          const currentEntries = readReviewLibrary();
          localStorage.setItem(reviewLibraryKey, JSON.stringify(currentEntries.filter(item => item.id !== entry.id)));
          if (latestReviewId === entry.id) {
            latestReviewId = null;
            document.querySelector("#save-review-local").textContent = "Save on this device";
          }
          renderReviewLibrary();
        } catch {
          status.textContent = "The browser could not update its saved review library.";
        }
      });
      actions.append(open, remove);
      card.append(info, actions);
      list.append(card);
    }
  } catch {
    clearButton.disabled = false;
    status.textContent = "Browser storage is unavailable or unreadable. Use Remove all to reset it, or download receipts.";
  }
}

function renderReport(report, submittedInput, reviewId = null) {
  latestReport = report;
  latestReviewId = reviewId;
  report.criterion_assessments = normalizeCriterionAssessments(report.criterion_assessments, report.acceptance_criteria_text_presence || []);
  latestInput = submittedInput;
  latestClaim = nonEmptyLines(submittedInput?.claims || "")[0] || report.calls.find(item => item.intent === "FACT_CHECK_GENERAL")?.result?.claim || null;
  const verifySignalsButton = document.querySelector("#verify-signals");
  verifySignalsButton.hidden = !report.calls.some(item => typeof item.signal_hash === "string");
  verifySignalsButton.disabled = false;
  verifySignalsButton.textContent = "Verify signal records · read-only";
  document.querySelector("#save-review-local").textContent = latestReviewId ? "Update saved review" : "Save on this device";
  document.querySelector("#local-save-status").hidden = true;
  document.querySelector("#signal-verify-status").hidden = true;
  resultsSection.hidden = false;
  const statusTitles = {
    HUMAN_REVIEW_REQUIRED: "Results need human review",
    PARTIAL_RESULTS_REVIEW_REQUIRED: "Some checks did not return",
    INSUFFICIENT_EVIDENCE_REVIEW_REQUIRED: "Returned results lack sufficient evidence"
  };
  document.querySelector("#results-title").textContent = report.acp_job
    ? `ACP job ${report.acp_job.job_id} needs human review`
    : statusTitles[report.review_status] || "Review these results carefully";
  const reportedCost = report.requests_sent === 0
    ? "no paid checks"
    : report.total_cost_usd === null
      ? "cost unavailable"
      : `reported total USD ${report.total_cost_usd}`;
  const caseReference = report.case_reference ? ` · Case ${report.case_reference}` : "";
  const generatedAt = Number.isFinite(Date.parse(report.generated_at)) ? new Date(report.generated_at).toLocaleString() : "time unavailable";
  const targetLabel = report.acp_job ? "ACP job import · no Miner request" : `Miner ${report.miner_id}`;
  document.querySelector("#results-subtitle").textContent = `${report.mission_label}${caseReference} · ${targetLabel} · ${report.requests_sent} request${report.requests_sent === 1 ? "" : "s"} · ${reportedCost} · ${generatedAt}`;
  const reviewerAssessment = normalizeReviewerAssessment(report.reviewer_assessment);
  document.querySelector("#reviewer-conclusion").value = reviewerAssessment?.conclusion || "not_assessed";
  document.querySelector("#reviewer-rationale").value = reviewerAssessment?.rationale || "";
  document.querySelector("#reviewer-save-status").textContent = reviewerAssessment
    ? "Reviewer notes are held in this page and included only if you download or copy this receipt."
    : "No reviewer conclusion recorded. Notes stay local and are included only if you download or copy this receipt.";
  const insufficientFactCheck = report.calls.some(item => item.intent === "FACT_CHECK_GENERAL" && item.response_assessment?.status === "insufficient_evidence");
  const followup = document.querySelector("#followup-suggestion");
  const firstClaim = latestClaim;
  followup.hidden = !insufficientFactCheck || !firstClaim;
  if (!followup.hidden) {
    document.querySelector("#followup-copy").textContent = `Prepare WEB_SEARCH_GENERAL for “${firstClaim}”. The brief and deliverable stay local; only the search query is sent after you reconfirm paid requests and submit. Download this receipt first if you want to keep it.`;
  }
  const criteria = document.querySelector("#criteria-results");
  criteria.replaceChildren();
  if (report.acp_job) {
    const acpCard = document.createElement("div");
    acpCard.className = "acp-import-summary";
    appendText(acpCard, "strong", "", "Virtuals ACP v2 job history · imported from local CLI JSON");
    appendText(acpCard, "p", "", `Job ${report.acp_job.job_id} · chain ${report.acp_job.chain_id} · reported status ${report.acp_job.status} · ${report.acp_job.entry_count} history entries`);
    appendText(acpCard, "p", "", `${report.acp_job.requirement_message_count} requirement message(s) · ${report.acp_job.deliverable_message_count} deliverable message(s)`);
    appendText(acpCard, "p", "", "EvidenceGate did not authenticate this file or independently verify the chain state. No ACP payment or job action was taken.");
    criteria.append(acpCard);
  }
  if (!report.acceptance_criteria_text_presence.length) appendText(criteria, "p", "empty-criteria", "No acceptance criteria were supplied.");
  else {
    appendText(criteria, "h3", "criteria-heading", "Acceptance criteria · human review");
    appendText(criteria, "p", "criteria-instruction", "Text presence is checked automatically. Assess whether the deliverable actually meets each criterion; these notes stay in this browser and appear only in exported receipts.");
  }
  if (submittedInput?.checks?.includes("media_verification")) {
    const assetUrl = safeReviewAssetUrl(submittedInput.assetUrl);
    if (assetUrl) {
      const assetReview = document.createElement("div");
      assetReview.className = "asset-human-review";
      const kind = submittedInput.assetKind === "video" ? "video" : "image";
      appendText(assetReview, "strong", "", `Creative asset · ${kind} · human inspection`);
      appendText(assetReview, "p", "", "Open the source asset to compare it with the task requirements. EvidenceGate does not score visual quality or verify every frame.");
      const link = document.createElement("a");
      link.href = assetUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer nofollow";
      link.textContent = `Open source ${kind} in a new tab`;
      assetReview.append(link);
      criteria.append(assetReview);
    }
  }
  for (const [index, item] of report.acceptance_criteria_text_presence.entries()) {
    const row = document.createElement("article");
    row.className = "criterion-item";
    const copy = document.createElement("div");
    copy.className = "criterion-copy";
    appendText(copy, "strong", "", item.criterion);
    appendText(copy, "span", "criterion-status", `Text presence: ${item.text_presence.replaceAll("_", " ")}`);
    const review = document.createElement("div");
    review.className = "criterion-human-review";
    const select = document.createElement("select");
    select.setAttribute("aria-label", `Human assessment for ${item.criterion}`);
    for (const [value, label] of Object.entries(criterionAssessmentLabels)) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = report.criterion_assessments[index].status;
    select.addEventListener("change", () => {
      latestReport.criterion_assessments[index].status = select.value;
    });
    const notes = document.createElement("textarea");
    notes.maxLength = 1000;
    notes.rows = 2;
    notes.placeholder = "Evidence or rationale · local only";
    notes.setAttribute("aria-label", `Reviewer notes for ${item.criterion}`);
    notes.value = report.criterion_assessments[index].notes;
    notes.addEventListener("input", () => {
      latestReport.criterion_assessments[index].notes = notes.value.slice(0, 1000);
    });
    review.append(select, notes);
    row.append(copy, review);
    criteria.append(row);
  }
  const calls = document.querySelector("#call-results");
  calls.replaceChildren();
  for (const [callIndex, item] of report.calls.entries()) {
    const card = document.createElement("article");
    card.className = "call-card";
    appendText(card, "h3", "", item.title);
    appendText(card, "span", `call-status${item.status === "unavailable" ? " unavailable" : ""}`, item.status.replaceAll("_", " "));
    const meta = document.createElement("div");
    meta.className = "call-meta";
    appendText(meta, "span", "", item.intent);
    appendText(meta, "span", "", `Target Miner ${item.miner_id ?? report.miner_id}`);
    appendText(meta, "span", "", `USD ${item.cost_usd ?? "Unavailable"}`);
    appendText(meta, "span", "", `${item.elapsed_ms ?? "?"} ms`);
    if (item.served_by) appendText(meta, "span", "", `Scorer ${item.served_by}`);
    calls.append(card);
    card.append(meta);
    if (item.signal_hash) appendText(meta, "span", "", `Signal ${item.signal_hash}`);
    if (item.signal_verification) {
      const verification = document.createElement("div");
      verification.className = "response-assessment";
      const labels = {
        node_verified: "Signal record found · node reports Keccak verification passed",
        node_check_failed: "Signal record found · node reports verification failed",
        receipt_result_mismatch: "Signal hash is valid, but its recorded result differs from this receipt",
        metadata_mismatch: "Signal record metadata does not match this request",
        hash_mismatch: "Signal lookup returned a different hash",
        not_found: "Signal record was not found",
        lookup_unavailable: "Signal record lookup unavailable",
        invalid_record: "Signal record response could not be verified",
        invalid_signal_hash: "Signal hash format is invalid"
      };
      const resultMatch = item.signal_verification.receipt_result_matches;
      const signalLabel = item.signal_verification.status === "node_verified" && resultMatch === true
        ? "Signal record verified · receipt result matches the stored response"
        : item.signal_verification.status === "node_verified" && resultMatch === null
          ? "Signal record verified · receipt result comparison unavailable"
          : labels[item.signal_verification.status] || "Signal record check unavailable";
      appendText(verification, "strong", "", signalLabel);
      appendText(verification, "p", "", "This reports Telegraph's own hash verification and checks the recorded intent, miner, and receipt result when available. It does not verify answer accuracy, source relevance, evaluator scoring, or rank.");
      const details = document.createElement("details");
      appendText(details, "summary", "", "Signal lookup details");
      appendText(details, "pre", "transport-diagnostics", JSON.stringify(item.signal_verification, null, 2));
      verification.append(details);
      card.append(verification);
      const recordedEvidence = item.signal_verification.recorded_evidence;
      if (Array.isArray(recordedEvidence) && recordedEvidence.length) {
        const recordedSources = document.createElement("div");
        recordedSources.className = "evidence-links";
        appendText(recordedSources, "strong", "", `Source metadata recorded in signal · ${recordedEvidence.length}`);
        appendText(recordedSources, "p", "", "Titles and excerpts are shown as the node recorded them. EvidenceGate does not judge whether they support the claim.");
        const list = document.createElement("ul");
        for (const [sourceIndex, source] of recordedEvidence.entries()) {
          const row = document.createElement("li");
          if (source.url) {
            const anchor = document.createElement("a");
            anchor.href = source.url;
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer nofollow";
            anchor.textContent = source.title || source.url;
            row.append(anchor);
          } else if (source.title) appendText(row, "span", "", source.title);
          if (source.excerpt) appendText(row, "p", "", `Rating/excerpt: ${source.excerpt}`);
          if (source.published_at) appendText(row, "small", "", `Published ${source.published_at}`);
          const reviewLabel = document.createElement("label");
          reviewLabel.className = "source-review-label";
          appendText(reviewLabel, "span", "", "Your source assessment · local only");
          const reviewSelect = document.createElement("select");
          reviewSelect.setAttribute("aria-label", `Your assessment of ${source.title || source.url || "this source"}`);
          for (const [value, label] of [
            ["not_reviewed", "Not reviewed"],
            ["supports", "Supports the claim"],
            ["contradicts", "Contradicts the claim"],
            ["unrelated", "Unrelated to the claim"],
            ["inconclusive", "Inconclusive"]
          ]) {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            reviewSelect.append(option);
          }
          reviewSelect.value = ["not_reviewed", "supports", "contradicts", "unrelated", "inconclusive"].includes(source.reviewer_assessment)
            ? source.reviewer_assessment
            : "not_reviewed";
          reviewSelect.addEventListener("change", () => {
            latestReport.calls[callIndex].signal_verification.recorded_evidence[sourceIndex].reviewer_assessment = reviewSelect.value;
          });
          reviewLabel.append(reviewSelect);
          row.append(reviewLabel);
          list.append(row);
        }
        recordedSources.append(list);
        card.append(recordedSources);
      }
    }
    if (item.error) appendText(card, "p", "call-error", item.error);
    if (item.request_diagnostics) {
      const details = document.createElement("details");
      appendText(details, "summary", "", "Transport diagnostics (credentials redacted)");
      appendText(details, "pre", "transport-diagnostics", JSON.stringify(item.request_diagnostics, null, 2));
      card.append(details);
    }
    if (item.response_assessment) {
      const assessment = document.createElement("div");
      assessment.className = `response-assessment ${item.response_assessment.status}`;
      appendText(assessment, "strong", "", item.response_assessment.status.replaceAll("_", " "));
      const notes = document.createElement("ul");
      for (const note of item.response_assessment.notes) appendText(notes, "li", "", note);
      assessment.append(notes);
      card.append(assessment);
    }
    const sources = evidenceLinks(item.result);
    if (sources.length) {
      const sourceList = document.createElement("div");
      sourceList.className = "evidence-links";
      appendText(sourceList, "strong", "", `Evidence links · ${sources.length}`);
      const list = document.createElement("ul");
      for (const [href, title] of sources) {
        const row = document.createElement("li");
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer nofollow";
        anchor.textContent = title || href;
        row.append(anchor);
        list.append(row);
      }
      sourceList.append(list);
      card.append(sourceList);
    }
    if (item.result !== undefined && item.result !== null) appendText(card, "pre", "call-result", JSON.stringify(item.result, null, 2));
    if (item.result === null && !item.error) appendText(card, "p", "call-error", "The Engine returned no recognized result field; inspect the response receipt before drawing a conclusion.");
  }
  if (!report.calls.length && report.acp_job) appendText(calls, "p", "empty-criteria", "This is a local review only. No Telegraph check or paid request was made.");
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.querySelector("#prepare-followup").addEventListener("click", () => {
  const claim = latestClaim;
  if (!claim) return;
  mission.value = "agent_verification";
  for (const check of checks) check.checked = check.value === "web_search";
  const taskBrief = document.querySelector("#task-brief");
  const deliverable = document.querySelector("#deliverable");
  if (!taskBrief.value.trim()) taskBrief.value = "Find current, reliable sources relevant to this factual claim.";
  if (!deliverable.value.trim()) {
    deliverable.value = claim;
    document.querySelector("#deliverable-count").textContent = `${claim.length.toLocaleString()} / 12,000`;
  }
  if (!document.querySelector("#case-reference").value && latestReport?.case_reference) {
    document.querySelector("#case-reference").value = latestReport.case_reference;
  }
  document.querySelector("#research-question").value = claim;
  document.querySelector("#paid-consent").checked = false;
  showError("");
  updateFormState();
  form.scrollIntoView({ behavior: "smooth", block: "start" });
  document.querySelector("#research-question").focus({ preventScroll: true });
});

const receiptFile = document.querySelector("#receipt-file");
document.querySelector("#load-receipt-button").addEventListener("click", () => receiptFile.click());
receiptFile.addEventListener("change", async () => {
  const file = receiptFile.files?.[0];
  if (!file) return;
  const status = document.querySelector("#receipt-load-status");
  status.hidden = false;
  status.classList.remove("load-error");
  try {
    if (file.size > 512 * 1024) throw new Error("Receipt file must be 512 KB or smaller.");
    const receipt = normalizeReceipt(JSON.parse(await file.text()));
    const context = inputFromReceipt(receipt);
    latestAcpImport = null;
    document.querySelector("#review-acp-locally").disabled = true;
    document.querySelector("#clear-acp-import").disabled = true;
    document.querySelector("#acp-import-status").hidden = true;
    renderReport(receipt, context);
    status.textContent = "Receipt loaded in this browser. No Telegraph request was sent.";
  } catch (error) {
    status.classList.add("load-error");
    status.textContent = error.message || "Could not read this receipt.";
  } finally {
    receiptFile.value = "";
  }
});

const acpFile = document.querySelector("#acp-file");
document.querySelector("#load-acp-button").addEventListener("click", () => acpFile.click());
acpFile.addEventListener("change", async () => {
  const file = acpFile.files?.[0];
  if (!file) return;
  latestAcpImport = null;
  document.querySelector("#review-acp-locally").disabled = true;
  document.querySelector("#clear-acp-import").disabled = true;
  const status = document.querySelector("#acp-import-status");
  status.hidden = false;
  status.classList.remove("load-error");
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error("ACP history file must be 2 MB or smaller.");
    const imported = parseAcpJobHistory(JSON.parse(await file.text()));
    latestAcpImport = imported.metadata;
    mission.value = "marketplace_job";
    document.querySelector("#task-brief").value = imported.taskBrief;
    document.querySelector("#case-reference").value = `ACP v2 job ${imported.metadata.job_id} · chain ${imported.metadata.chain_id}`;
    document.querySelector("#deliverable").value = imported.deliverable;
    document.querySelector("#deliverable-count").textContent = `${imported.deliverable.length.toLocaleString()} / 12,000`;
    document.querySelector("#criteria").value = "";
    for (const check of checks) check.checked = false;
    document.querySelector("#paid-consent").checked = false;
    document.querySelector("#review-acp-locally").disabled = false;
    document.querySelector("#clear-acp-import").disabled = false;
    const deliverableNote = imported.metadata.deliverable_message_count
      ? " The latest deliverable message was copied into the form."
      : " No deliverable message was found; add the submitted work before reviewing it.";
    status.textContent = `Loaded ACP job ${imported.metadata.job_id} on chain ${imported.metadata.chain_id} with status ${imported.metadata.status}. Fields are local; no request was sent.${deliverableNote} Add your own acceptance criteria; they are not inferred from the job requirement.`;
    updateFormState();
  } catch (error) {
    status.classList.add("load-error");
    status.textContent = error.message || "Could not read this ACP job-history file.";
  } finally {
    acpFile.value = "";
  }
});

document.querySelector("#clear-acp-import").addEventListener("click", () => {
  latestAcpImport = null;
  document.querySelector("#review-acp-locally").disabled = true;
  document.querySelector("#clear-acp-import").disabled = true;
  const status = document.querySelector("#acp-import-status");
  status.hidden = false;
  status.classList.remove("load-error");
  status.textContent = "ACP source attribution cleared. The populated form fields remain; no data was sent.";
});

document.querySelector("#review-acp-locally").addEventListener("click", () => {
  if (!latestAcpImport) return;
  const data = readForm();
  const criteria = nonEmptyLines(data.criteria);
  const deliverableText = data.deliverable.toLocaleLowerCase();
  const report = {
    application: "EvidenceGate",
    generated_at: new Date().toISOString(),
    mission_label: "Discord opportunity #08 · ACP job delivery review",
    case_reference: data.reference || `ACP v2 job ${latestAcpImport.job_id}`,
    miner_id: "Not called",
    review_status: "HUMAN_REVIEW_REQUIRED",
    interpretation: "This is a local human review of user-imported ACP CLI data. EvidenceGate did not authenticate the import or independently verify chain state. It did not send a paid request or take an ACP job action.",
    acceptance_criteria_text_presence: criteria.map(criterion => ({
      criterion,
      text_presence: deliverableText.includes(criterion.toLocaleLowerCase()) ? "present_in_deliverable" : "not_found_in_deliverable"
    })),
    criterion_assessments: [],
    requests_sent: 0,
    total_cost_usd: null,
    acp_job: structuredClone(latestAcpImport),
    calls: []
  };
  renderReport(report, { ...data, checks: [] });
});

document.querySelector("#save-review-local").addEventListener("click", () => {
  if (!latestReport) return;
  const status = document.querySelector("#local-save-status");
  const action = latestReviewId ? "update this saved receipt" : "save this receipt";
  const recordType = latestReport.acp_job ? "ACP job review" : "Telegraph receipt";
  if (!window.confirm(`Save this ${recordType} and reviewer annotations in this browser? This will ${action}. The task brief and deliverable will be omitted, but criteria, case references, provider results, source excerpts, and reviewer notes may remain. Browser storage is not encrypted; avoid sensitive data.`)) return;
  try {
    const report = structuredClone(latestReport);
    delete report.local_context;
    const reportJson = JSON.stringify(report);
    if (reportJson.length > reviewLibraryMaxEntryChars) throw new Error("This receipt is too large for the local review library. Download it instead.");
    const entries = readReviewLibrary();
    const id = latestReviewId || `review-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const entry = { id, saved_at: new Date().toISOString(), report };
    const updated = [entry, ...entries.filter(item => item.id !== id)].slice(0, reviewLibraryMaxEntries);
    const serialized = JSON.stringify(updated);
    if (serialized.length > reviewLibraryMaxChars) throw new Error("The local review library is full. Delete an older review or download this receipt instead.");
    localStorage.setItem(reviewLibraryKey, serialized);
    latestReviewId = id;
    document.querySelector("#save-review-local").textContent = "Update saved review";
    status.hidden = false;
    status.textContent = "Saved on this device. The task brief and deliverable were omitted; no data was sent to Telegraph.";
    renderReviewLibrary();
  } catch (error) {
    status.hidden = false;
    status.textContent = error.message || "The browser could not save this review.";
  }
});

document.querySelector("#clear-review-library").addEventListener("click", () => {
  if (!window.confirm("Remove all saved EvidenceGate reviews from this browser? This cannot be undone.")) return;
  try {
    localStorage.removeItem(reviewLibraryKey);
    latestReviewId = null;
    document.querySelector("#save-review-local").textContent = "Save on this device";
    document.querySelector("#local-save-status").hidden = true;
    renderReviewLibrary();
  } catch {
    document.querySelector("#review-library-status").textContent = "The browser could not remove its saved reviews.";
  }
});

document.querySelector("#load-suggested").addEventListener("click", () => {
  const desired = new Set(suggestedChecks[mission.value] || []);
  for (const check of checks) check.checked = desired.has(check.value);
  showError("");
  updateFormState();
});

for (const check of checks) check.addEventListener("change", updateFormState);
mission.addEventListener("change", updateFormState);
document.querySelector("#claims").addEventListener("input", updateFormState);
document.querySelector("#deliverable").addEventListener("input", event => {
  document.querySelector("#deliverable-count").textContent = `${event.target.value.length.toLocaleString()} / 12,000`;
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  showError("");
  const data = readForm();
  if (!data.confirmPaidRequests) return showError("Confirm the paid-request notice before continuing.");
  if (plannedRequestCount() > 4) return showError("A review is limited to four paid requests.");
  submitButton.disabled = true;
  submitButton.querySelector("span:first-child").textContent = "Waiting for Telegraph…";
  try {
    const response = await fetch("/api/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data)
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `Request failed with HTTP ${response.status}.`);
    renderReport(latestAcpImport ? { ...body, acp_job: structuredClone(latestAcpImport) } : body, data);
  } catch (error) {
    showError(error.message || "EvidenceGate could not complete the request.");
  } finally {
    document.querySelector("#paid-consent").checked = false;
    updateFormState();
  }
});

document.querySelector("#verify-signals").addEventListener("click", async event => {
  if (!latestReport) return;
  const button = event.currentTarget;
  const status = document.querySelector("#signal-verify-status");
  const signals = latestReport.calls
    .filter(item => typeof item.signal_hash === "string")
    .map(item => ({ signal_hash: item.signal_hash, intent: item.intent, expected_result: item.result ?? null }));
  if (!signals.length) return;

  button.disabled = true;
  button.textContent = "Checking signal records…";
  status.hidden = false;
  status.textContent = "Looking up recorded signals. This is read-only and does not send another paid request.";
  try {
    const response = await fetch("/api/verify-signals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signals })
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `Signal lookup failed with HTTP ${response.status}.`);
    const verificationByKey = new Map((body.checks || []).map(item => [`${item.intent}:${item.signal_hash}`, item.signal_verification]));
    latestReport = {
      ...latestReport,
      calls: latestReport.calls.map(item => {
        const verification = verificationByKey.get(`${item.intent}:${item.signal_hash}`);
        if (!verification) return item;
        const priorReviews = new Map((item.signal_verification?.recorded_evidence || []).map(source => [
          `${source.url || ""}|${source.title || ""}|${source.excerpt || ""}`,
          source.reviewer_assessment
        ]));
        const recordedEvidence = (verification.recorded_evidence || []).map(source => {
          const reviewerAssessment = priorReviews.get(`${source.url || ""}|${source.title || ""}|${source.excerpt || ""}`);
          return reviewerAssessment ? { ...source, reviewer_assessment: reviewerAssessment } : source;
        });
        return { ...item, signal_verification: { ...verification, recorded_evidence: recordedEvidence } };
      })
    };
    renderReport(latestReport, latestInput, latestReviewId);
    status.hidden = false;
    status.textContent = `Checked ${body.checks.length} signal record${body.checks.length === 1 ? "" : "s"}. The node check does not establish answer accuracy or scoring.`;
  } catch (error) {
    status.hidden = false;
    status.textContent = error.message || "EvidenceGate could not check the signal records.";
  } finally {
    button.disabled = false;
    button.textContent = "Recheck signal records · read-only";
    button.hidden = !latestReport?.calls?.some(item => typeof item.signal_hash === "string");
  }
});

function saveReviewerAssessment() {
  if (!latestReport) return;
  const conclusion = document.querySelector("#reviewer-conclusion").value;
  const rationale = document.querySelector("#reviewer-rationale").value.slice(0, 3000);
  const normalized = normalizeReviewerAssessment({ conclusion, rationale });
  if (normalized) {
    normalized.assessed_at = new Date().toISOString();
    latestReport = { ...latestReport, reviewer_assessment: normalized };
    document.querySelector("#reviewer-save-status").textContent = "Reviewer notes are held in this page and included only if you download or copy this receipt.";
  } else {
    const { reviewer_assessment, ...report } = latestReport;
    latestReport = report;
    document.querySelector("#reviewer-save-status").textContent = "No reviewer conclusion recorded. Notes stay local and are included only if you download or copy this receipt.";
  }
}

document.querySelector("#reviewer-conclusion").addEventListener("change", saveReviewerAssessment);
document.querySelector("#reviewer-rationale").addEventListener("input", saveReviewerAssessment);

document.querySelector("#download-json").addEventListener("click", () => {
  if (!latestReport) return;
  const exportReport = makeExportReport();
  const blob = new Blob([JSON.stringify(exportReport, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `evidencegate-${fileTimestamp(latestReport.generated_at)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

function makeExportReport() {
  const report = structuredClone(latestReport);
  delete report.local_context;
  if (document.querySelector("#include-context").checked && latestInput) {
    report.local_context = {
      task_brief: latestInput.taskBrief,
      case_reference: latestInput.reference || null,
      deliverable: latestInput.deliverable,
      acceptance_criteria: nonEmptyLines(latestInput.criteria),
      selected_checks: latestInput.checks,
      check_inputs: {
        claims: nonEmptyLines(latestInput.claims),
        research_question: latestInput.researchQuestion || null,
        security_target: latestInput.securityTarget || null,
        verification_content: latestInput.verificationContent || null,
        asset_kind: latestInput.assetKind || null,
        asset_url: latestInput.assetUrl || null
      }
    };
  }
  return report;
}

function jsonFence(value) {
  const longest = Math.max(0, ...(value.match(/`+/g) || []).map(run => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}

document.querySelector("#download-markdown").addEventListener("click", () => {
  if (!latestReport) return;
  const report = makeExportReport();
  const lines = [
    "# EvidenceGate review receipt",
    "",
    `- Workflow: ${report.mission_label}`,
    ...(report.case_reference ? [`- Case: ${report.case_reference}`] : []),
    `- Review state: ${report.review_status}`,
    `- ${report.acp_job ? "Source" : "Miner"}: ${report.acp_job ? `Virtuals ACP job ${report.acp_job.job_id} · chain ${report.acp_job.chain_id} · imported status ${report.acp_job.status}` : report.miner_id}`,
    `- Requests sent: ${report.requests_sent}`,
    `- Engine-reported total cost USD: ${report.total_cost_usd ?? "Unavailable"}`,
    `- Created: ${report.generated_at}`,
    "",
    report.interpretation,
    ...(report.acp_job ? [
      "",
      "## Virtuals ACP v2 job history import",
      "",
      `- Job ID: ${report.acp_job.job_id}`,
      `- Chain ID: ${report.acp_job.chain_id}`,
      `- Status in imported CLI output: ${report.acp_job.status}`,
      `- History entries: ${report.acp_job.entry_count}`,
      `- Requirement messages: ${report.acp_job.requirement_message_count}`,
      `- Deliverable messages: ${report.acp_job.deliverable_message_count}`,
      `- Imported at: ${report.acp_job.imported_at}`,
      "- User-selected CLI data; EvidenceGate did not authenticate this file or independently verify chain state."
    ] : []),
    ...(report.reviewer_assessment ? [
      "",
      "## Human reviewer conclusion (local annotation)",
      "",
      `- Conclusion: ${reviewerConclusionLabels[report.reviewer_assessment.conclusion] || "Not assessed"}`,
      ...(report.reviewer_assessment.rationale ? [`- Rationale: ${report.reviewer_assessment.rationale}`] : []),
      "- This is a reviewer annotation, not a Miner result or automated pass decision."
    ] : []),
    "",
    "## Acceptance-criteria text presence",
    "",
    ...(report.acceptance_criteria_text_presence.length
      ? report.acceptance_criteria_text_presence.map(item => `- ${item.text_presence}: ${item.criterion}`)
      : ["No acceptance criteria were supplied." ]),
    "",
    "## Human acceptance-criteria assessment (local annotations)",
    "",
    ...(report.criterion_assessments?.length
      ? report.criterion_assessments.map(item => `- ${criterionAssessmentLabels[item.status] || "Not assessed"}: ${item.criterion}${item.notes ? ` — ${item.notes}` : ""}`)
      : ["No criterion-level reviewer assessment was recorded."]),
    "",
    "## Telegraph calls",
    "",
    ...(!report.calls.length ? ["No Telegraph requests were made for this local ACP review.", ""] : [])
  ];
  for (const item of report.calls) {
    lines.push(`### ${item.intent}`, "", `- Request status: ${item.status}`, `- Response assessment: ${item.response_assessment?.status ?? "Not assessed by EvidenceGate"}`, `- Scorer: ${item.served_by ?? "Unavailable"}`, `- Cost USD: ${item.cost_usd ?? "Unavailable"}`, `- Signal: ${item.signal_hash ?? "Unavailable"}`, `- Response time: ${item.elapsed_ms ?? "Unavailable"} ms`);
    if (item.signal_verification) lines.push(`- Signal record check: ${item.signal_verification.status}; receipt result matches recorded response: ${item.signal_verification.receipt_result_matches ?? "unavailable"} (node-reported; not answer-quality or scoring evidence)`);
    if (item.signal_verification?.recorded_evidence?.length) {
      lines.push("", "#### Human source review", "");
      for (const source of item.signal_verification.recorded_evidence) {
        lines.push(`- ${source.reviewer_assessment ?? "not_reviewed"}: ${source.title || source.url || "Source"}${source.excerpt ? ` — ${source.excerpt}` : ""}`);
      }
    }
    if (item.response_assessment?.notes?.length) lines.push(...item.response_assessment.notes.map(note => `- Assessment note: ${note}`));
    if (item.error) lines.push(`- Error: ${item.error}`);
    if (item.request_diagnostics) {
      lines.push(
        "",
        "#### Transport diagnostics (credentials redacted)",
        "",
        "```json",
        JSON.stringify(item.request_diagnostics, null, 2),
        "```"
      );
    }
    if (item.result !== undefined && item.result !== null) {
      const json = JSON.stringify(item.result, null, 2);
      const fence = jsonFence(json);
      lines.push("", `${fence}json`, json, fence);
    }
    lines.push("");
  }
  if (report.local_context) {
    const json = JSON.stringify(report.local_context, null, 2);
    const fence = jsonFence(json);
    lines.push("## Local context included by request", "", "This section was included only because the report-download context option was selected.", "", `${fence}json`, json, fence, "");
  }
  lines.push("A returned response is not proof that the task passed or that a payment should be approved.");
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `evidencegate-${fileTimestamp(report.generated_at)}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

document.querySelector("#copy-summary").addEventListener("click", async event => {
  if (!latestReport) return;
  const lines = [
    `# EvidenceGate review`,
    `- Workflow: ${latestReport.mission_label}`,
    ...(latestReport.case_reference ? [`- Case: ${latestReport.case_reference}`] : []),
    `- Status: ${latestReport.review_status}`,
    `- ${latestReport.acp_job ? "Source" : "Miner"}: ${latestReport.acp_job ? `Virtuals ACP job ${latestReport.acp_job.job_id} · chain ${latestReport.acp_job.chain_id} · imported status ${latestReport.acp_job.status}` : latestReport.miner_id}`,
    `- Requests: ${latestReport.requests_sent}`,
    `- Engine-reported total USD: ${latestReport.total_cost_usd ?? "Unavailable"}`,
    ...latestReport.calls.map(item => `- ${item.intent}: ${item.status}; assessment ${item.response_assessment?.status ?? "not assessed"}; signal record ${item.signal_verification?.status ?? "not checked"}; receipt result match ${item.signal_verification?.receipt_result_matches ?? "unavailable"}; cost USD ${item.cost_usd ?? "Unavailable"}; signal ${item.signal_hash ?? "Unavailable"}`),
    ...latestReport.calls.flatMap(item => (item.signal_verification?.recorded_evidence || []).map(source => `  - Source review ${source.reviewer_assessment ?? "not_reviewed"}: ${source.title || source.url || "Source"}`)),
    ...(latestReport.criterion_assessments || []).map(item => `- Criterion review (local) · ${criterionAssessmentLabels[item.status] || "Not assessed"}: ${item.criterion}${item.notes ? ` — ${item.notes}` : ""}`),
    ...(latestReport.reviewer_assessment ? [
      `- Human reviewer conclusion (local): ${reviewerConclusionLabels[latestReport.reviewer_assessment.conclusion] || "Not assessed"}`,
      ...(latestReport.reviewer_assessment.rationale ? [`- Reviewer rationale: ${latestReport.reviewer_assessment.rationale}`] : [])
    ] : []),
    "",
    latestReport.interpretation
  ];
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    event.currentTarget.textContent = "Copied";
    setTimeout(() => { event.currentTarget.textContent = "Copy summary"; }, 1500);
  } catch { showError("Clipboard access was unavailable. Use Download JSON instead."); }
});

fetch("/api/health").then(response => response.json()).then(status => {
  const node = document.querySelector("#connection-status");
  node.textContent = status.paid_requests_configured ? "Key loaded · upstream not checked" : "API key not configured";
  document.querySelector(".live-dot").classList.toggle("ready", status.paid_requests_configured);
}).catch(() => { document.querySelector("#connection-status").textContent = "Local service unavailable"; });

renderReviewLibrary();
updateFormState();
