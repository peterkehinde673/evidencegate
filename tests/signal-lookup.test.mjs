import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { reviewWork, verifySignalRecord } from "../src/core.mjs";

const signalHash = `0x${"a".repeat(64)}`;
const input = {
  mission: "enterprise_decision",
  taskBrief: "Check one factual claim.",
  deliverable: "The Eiffel Tower is located in Paris, France.",
  claims: ["The Eiffel Tower is located in Paris, France."],
  checks: ["fact_check"],
  confirm_paid_requests: true
};

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("signal lookup is read-only, checks request metadata, and preserves the paid result", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url) === "https://backend.example/engine/ask/5530") {
      assert.equal(options.method, "POST");
      assert.equal(options.headers.authorization, "Bearer test-key");
      assert.deepEqual(JSON.parse(options.body), {
        intent: "FACT_CHECK_GENERAL",
        params: { claim: "The Eiffel Tower is located in Paris, France." }
      });
      return response({
        miner_id: "5530",
        result: { claim: "The Eiffel Tower is located in Paris, France.", verdict: "unverified" },
        cost_usd: 0.01,
        signal_hash: signalHash
      });
    }
    assert.equal(String(url), `https://devnode.example/engine/v1/signal/${signalHash}`);
    assert.equal(options.method, undefined);
    assert.equal(options.headers.authorization, undefined);
    return response({
      signal_hash: signalHash,
      signal: { signal_hash: signalHash, intent_id: "FACT_CHECK_GENERAL", subnet_id: "5530" },
      payload: {
        intent_id: "FACT_CHECK_GENERAL",
        subnet_id: "5530",
        response: {
          answer: { claim: "The Eiffel Tower is located in Paris, France.", verdict: "unverified" },
          evidence: [{
            title: "Example fact-check review",
            excerpt: "False",
            url: "https://factcheck.example/review",
            published_at: "2026-11-01T00:00:00Z"
          }]
        }
      },
      verification: { algorithm: "keccak256", verified: true }
    });
  };

  try {
    const report = await reviewWork(input, {
      apiKey: "test-key",
      apiBase: "https://backend.example",
      signalBase: "https://devnode.example",
      minerId: "5530"
    });
    assert.equal(requests.length, 2);
    assert.equal(report.calls[0].status, "returned_for_review");
    assert.equal(report.calls[0].signal_hash, signalHash);
    assert.equal(report.calls[0].signal_verification.status, "node_verified");
    assert.equal(report.calls[0].signal_verification.intent_matches, true);
    assert.equal(report.calls[0].signal_verification.miner_matches, true);
    assert.equal(report.calls[0].signal_verification.receipt_result_matches, true);
    assert.equal(report.calls[0].signal_verification.recorded_evidence[0].title, "Example fact-check review");
    assert.equal(report.calls[0].cost_usd, 0.01);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a valid node signal cannot validate a receipt whose displayed result was changed", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => response({
    signal_hash: signalHash,
    signal: { signal_hash: signalHash, intent_id: "FACT_CHECK_GENERAL", subnet_id: "5530" },
    payload: {
      intent_id: "FACT_CHECK_GENERAL",
      subnet_id: "5530",
      response: { answer: { claim: "The Eiffel Tower is in Paris.", verdict: "true" } }
    },
    verification: { algorithm: "keccak256", verified: true }
  });

  try {
    const result = await verifySignalRecord(
      signalHash,
      "FACT_CHECK_GENERAL",
      "5530",
      "https://devnode.example",
      { claim: "The Eiffel Tower is in Paris.", verdict: "false" }
    );
    assert.equal(result.status, "receipt_result_mismatch");
    assert.equal(result.node_verified, true);
    assert.equal(result.hash_matches, true);
    assert.equal(result.receipt_result_matches, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("signal lookup failure does not discard or retry the paid result", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (requests.length === 1) {
      return response({
        miner_id: "5530",
        result: { claim: "Example claim", verdict: "unverified" },
        cost_usd: 0.01,
        signal_hash: signalHash
      });
    }
    return response({ message: "Not found" }, 404);
  };

  try {
    const report = await reviewWork(input, {
      apiKey: "test-key",
      apiBase: "https://backend.example",
      signalBase: "https://devnode.example",
      minerId: "5530"
    });
    assert.equal(requests.length, 2);
    assert.equal(report.calls[0].status, "returned_for_review");
    assert.equal(report.calls[0].signal_verification.status, "not_found");
    assert.equal(report.calls[0].cost_usd, 0.01);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("browser client script parses after signal verification UI changes", async () => {
  const source = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new vm.Script(source));
});
