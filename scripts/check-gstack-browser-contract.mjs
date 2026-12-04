import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { GSTACK_UPSTREAM_COMMIT } from "../src/gstack/gstack.mjs";

// protects=the exact pinned setup bypasses browser bootstrap with --no-browser;
// fails_when=the pin/blob or opt-out, launch, font, or discovery guards change;
// no_claim=live upstream setup, browser availability, or execution of downloaded code.
// Supply a separately downloaded, unexecuted setup file from the pinned revision.
assert(process.argv[2], "Usage: node scripts/check-gstack-browser-contract.mjs <pinned-setup-file>");
assert.equal(GSTACK_UPSTREAM_COMMIT, "237371474bda407ccd2344f696b9508c55006c2d");
const bytes = await fs.readFile(process.argv[2]);
const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
// Verified via GitHub's Git Trees API at the commit above, not from a fixture hash.
assert.equal(blob, "c810f60c7d4ff4daee4a7de68715c76855863dcd", "setup must be the exact pinned Git blob");
const setup = bytes.toString("utf8");
assert(setup.includes("--no-browser) export GSTACK_SKIP_PLAYWRIGHT=1 GSTACK_SKIP_FONTS=1; shift ;;"));
assert(setup.includes('if [ "${GSTACK_SKIP_PLAYWRIGHT:-0}" = "1" ]; then\n  _pw_fail skipped "GSTACK_SKIP_PLAYWRIGHT=1 — Chromium install skipped by request (#913)"\nelif [ -n "${_PLAYWRIGHT_UNSUPPORTED_ARCH:-}" ]; then'));
assert(setup.includes('elif ! ensure_playwright_browser; then\n  echo "Installing Playwright Chromium..."'));
assert(setup.includes('_PW_FAIL_REASON="${_PW_FAIL_REASON:+$_PW_FAIL_REASON,}$code"'));
assert(setup.includes('if [ -z "$_PW_FAIL_REASON" ] && ! ensure_playwright_browser; then'));
assert(setup.includes('[ "${GSTACK_SKIP_FONTS:-0}" = "1" ] && return 0'));
assert(setup.includes('elif [ -z "$_PW_FAIL_REASON" ]; then\n  # Only when Chromium is actually usable'));
assert(setup.includes('if [ "${GSTACK_SKIP_ASIDE:-}" != "1" ] && command -v aside >/dev/null 2>&1; then'));
console.log(`PASS static pinned gstack browser opt-out contract: ${GSTACK_UPSTREAM_COMMIT} (blob ${blob}); no upstream setup or browser executed`);
