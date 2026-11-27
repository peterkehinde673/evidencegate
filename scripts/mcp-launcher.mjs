#!/usr/bin/env node
import { spawn } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverPath = resolve(appDirectory, "src/mcp.mjs");
const defaultKeyPath = resolve(homedir(), ".config/telegraph/evidencegate.key");

async function loadApiKey() {
  if (typeof process.env.TELEGRAPH_API_KEY === "string" && process.env.TELEGRAPH_API_KEY.trim()) {
    return process.env.TELEGRAPH_API_KEY.trim();
  }

  const keyPath = resolve(process.env.TELEGRAPH_API_KEY_FILE || defaultKeyPath);
  let metadata;
  try {
    metadata = await lstat(keyPath);
  } catch {
    throw new Error("Telegraph key file is missing. Create a private key file as described in docs/mcp-clients.md.");
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error("Telegraph key path must be a regular, non-symlink file.");
  }
  if (process.platform !== "win32" && (metadata.mode & 0o077) !== 0) {
    throw new Error("Telegraph key file permissions are too broad. Restrict the file to its owner (mode 600).");
  }
  if (metadata.size < 1 || metadata.size > 8192) {
    throw new Error("Telegraph key file must contain a non-empty key under 8 KB.");
  }

  const key = (await readFile(keyPath, "utf8")).trim();
  if (!key || /[\r\n]/.test(key)) throw new Error("Telegraph key file must contain one non-empty key on a single line.");
  return key;
}

try {
  const apiKey = await loadApiKey();
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, TELEGRAPH_API_KEY: apiKey },
    stdio: "inherit"
  });
  child.once("error", () => {
    process.stderr.write("EvidenceGate could not start its MCP server.\n");
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
} catch (error) {
  process.stderr.write(`${error.message || "EvidenceGate MCP setup failed."}\n`);
  process.exitCode = 78;
}
