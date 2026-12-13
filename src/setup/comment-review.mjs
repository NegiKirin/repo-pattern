import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { assertCopyDestinationIsNotSymlink, ensureDir } from "../shared/fs-utils.mjs";

export const COMMENT_REVIEW_RULE = "rules/comment-review.md";
export const COMMENT_REVIEW_AGENT = "agents/comment-sicko.md";
const assets = [COMMENT_REVIEW_RULE, COMMENT_REVIEW_AGENT];

async function bundledAsset(asset) {
  return await fs.readFile(new URL(`../../.claude.example/${asset}`, import.meta.url));
}

export async function readCommentReviewAsset(target, asset) {
  const file = path.resolve(target, ".claude", asset);
  try {
    await assertCopyDestinationIsNotSymlink(path.dirname(file));
    if (!(await fs.lstat(file)).isFile()) return null;
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      return (await handle.stat()).isFile() ? await handle.readFile() : null;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code) || error.message.startsWith("copy destination must not be a symlink:")) return null;
    throw error;
  }
}

export async function installCommentReview(target, { dryRun, silent }) {
  const warnings = [];
  for (const asset of assets) {
    const destination = path.resolve(target, ".claude", asset);
    const content = await bundledAsset(asset);
    if (dryRun) {
      if (!silent) console.log(`[dry-run] install .claude/${asset} if missing`);
      continue;
    }
    await assertCopyDestinationIsNotSymlink(path.dirname(destination));
    await ensureDir(path.dirname(destination), { silent });
    try {
      await fs.writeFile(destination, content, { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (!(await readCommentReviewAsset(target, asset))?.equals(content)) {
        warnings.push(`Comment review: preserved existing .claude/${asset}; it differs from the bundled default.`);
      }
    }
  }
  return warnings;
}

export async function inspectCommentReview(target) {
  const [rule, agent] = await Promise.all(assets.map((asset) => readCommentReviewAsset(target, asset)));
  return {
    ruleMatches: rule?.equals(await bundledAsset(COMMENT_REVIEW_RULE)) ?? false,
    agentMatches: agent?.equals(await bundledAsset(COMMENT_REVIEW_AGENT)) ?? false,
    agentManifest: agent ? [{ path: path.basename(COMMENT_REVIEW_AGENT), sha256: createHash("sha256").update(agent).digest("hex") }] : []
  };
}
