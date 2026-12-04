import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { verifyGstackDocuments } from "../../src/gstack/gstack-documents.mjs";
import { verifyUpstreamManifest } from "../../src/gstack/gstack-upstream.mjs";
import { validateGstackRuntime } from "../../src/gstack/gstack-runtime.mjs";

test("gstack validators expose stable source diagnostics", async () => {
  const upstreamDiagnostics = [];
  const upstreamErrors = await verifyUpstreamManifest("/tmp", {}, upstreamDiagnostics);
  assert.equal(upstreamErrors.length, 1);
  assert.deepEqual(upstreamDiagnostics, [{ id: "gstack.upstream.manifest" }]);

  const documentDiagnostics = [];
  const documentErrors = await verifyGstackDocuments("/tmp", {}, documentDiagnostics);
  assert.equal(documentErrors.length, 1);
  assert.deepEqual(documentDiagnostics, [{ id: "gstack.documents.manifest" }]);
  const documentV2Diagnostics = [];
  const documentV2Errors = await verifyGstackDocuments("/tmp", { version: 2, files: [{ path: "keyword-error.md", sha256: "0".repeat(64) }] }, documentV2Diagnostics);
  assert.equal(documentV2Errors.length, 1);
  assert.deepEqual(documentV2Diagnostics, [{ id: "gstack.documents.file", resource: "keyword-error.md" }]);

  const checkout = await fs.mkdtemp(path.join(os.tmpdir(), "gstack-diagnostic-metadata-"));
  try {
    await fs.mkdir(path.join(checkout, ".repo-pattern-runtime"), { recursive: true });
    const result = await validateGstackRuntime(checkout, { browserSkipped: true, runCommand: async () => "" });
    assert.deepEqual(result.runtimeChecks.map(({ id }) => id), [
      "gstack.runtime.browse",
      "gstack.runtime.find-browse",
      "gstack.runtime.design",
      "gstack.runtime.pdf",
      "gstack.runtime.dependencies"
    ]);
  } finally {
    await fs.rm(checkout, { recursive: true, force: true });
  }
});
