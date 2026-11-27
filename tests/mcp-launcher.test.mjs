import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const appDirectory = fileURLToPath(new URL("..", import.meta.url));
const launcherPath = join(appDirectory, "scripts/mcp-launcher.mjs");

function runLauncher(env, requests = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcherPath], { env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
    child.stdin.end(requests.map(request => JSON.stringify(request)).join("\n") + (requests.length ? "\n" : ""));
  });
}

test("MCP key-file launcher serves discovery without exposing the key or making a paid call", async () => {
  const root = await mkdtemp(join(tmpdir(), "evidencegate-mcp-"));
  try {
    const configDir = join(root, ".config/telegraph");
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    const key = "evidencegate-test-key-must-not-appear";
    const keyPath = join(configDir, "evidencegate.key");
    await writeFile(keyPath, key, { mode: 0o600 });
    await chmod(keyPath, 0o600);

    const env = { ...process.env, HOME: root };
    delete env.TELEGRAPH_API_KEY;
    delete env.TELEGRAPH_API_KEY_FILE;
    const result = await runLauncher(env, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test-client", version: "1" } } },
      { jsonrpc: "2.0", id: 2, method: "tools/list" }
    ]);

    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.signal, null);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout.includes(key), false);
    const messages = result.stdout.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(messages[0].result.serverInfo.name, "telegraph-evidence-gate");
    assert.equal(messages[1].result.tools[0].name, "review_agent_work");
    assert.equal(messages[1].result.tools[0].inputSchema.properties.confirm_paid_requests.const, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("MCP key-file launcher refuses a key file readable by group or others", async () => {
  const root = await mkdtemp(join(tmpdir(), "evidencegate-mcp-"));
  try {
    const configDir = join(root, ".config/telegraph");
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    const key = "evidencegate-test-key-must-not-appear";
    const keyPath = join(configDir, "evidencegate.key");
    await writeFile(keyPath, key, { mode: 0o644 });
    await chmod(keyPath, 0o644);

    const env = { ...process.env, HOME: root };
    delete env.TELEGRAPH_API_KEY;
    delete env.TELEGRAPH_API_KEY_FILE;
    const result = await runLauncher(env);

    assert.equal(result.code, 78);
    assert.match(result.stderr, /permissions are too broad/i);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.includes(key), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
