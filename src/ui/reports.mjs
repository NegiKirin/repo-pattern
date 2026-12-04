import { printBox, style } from "./prompt.mjs";
import { buildAuditFindings } from "../audit.mjs";

const GROUPS = ["Workspace", "Settings & MCP", "ECC", "gstack"];

function renderRepair(repair, target) {
  if (!repair) return "Repair by restoring the expected workspace path or removing only confirmed unmanaged runtime items.";
  return `${repair.before}${repair.target ? quoteTarget(target) : ""}${repair.after || ""}`;
}

function safeText(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}

function quoteTarget(target) {
  return `'${safeText(target).replaceAll("'", "'\\''")}'`;
}

export function renderDoctor({ target, setupPipeline, checks, infoRows = [], notices, verbose }) {
  const failed = checks.filter((row) => !row.ok);
  const status = failed.length ? "FAIL" : "PASS";
  const groups = GROUPS.map((name) => {
    const rows = checks.filter((row) => row.group === name);
    const groupStatus = rows.some((row) => !row.ok) ? "FAIL" : rows.length ? "PASS" : "N/A";
    return { name, rows, status: groupStatus };
  });
  const messages = notices ?? infoRows.map((message) => ({ severity: "info", message }));
  const warnings = messages.filter(({ severity }) => severity === "warning").map(({ message }) => message);
  const information = messages.filter(({ severity }) => severity === "info").map(({ message }) => message);
  const lines = [
    `Target  ${safeText(target)}`,
    `Pipeline  ${safeText(setupPipeline)}`,
    `Status  ${status} · ${checks.length - failed.length} passed, ${failed.length} failed, ${checks.length} total`,
    "",
    ...groups.map(({ name, rows, status: groupStatus }) => `${name}  ${groupStatus} · ${rows.length - rows.filter((row) => !row.ok).length} passed, ${rows.filter((row) => !row.ok).length} failed, ${rows.length} total`),
    "",
    ...(failed.length ? ["Issues", ...failed.map((row) => `✗ ${safeText(row.label)}\n  Why: ${safeText(row.reason || "The expected workspace condition is not met.")}\n  Repair: ${safeText(renderRepair(row.repair, target))}`)] : []),
    ...(warnings.length ? ["Warnings", ...warnings.map((row) => `! ${safeText(row)}`)] : []),
    ...(information.length ? ["Information", ...information.map((row) => `i ${safeText(row)}`)] : []),
    ...(!verbose && !failed.length ? ["Run repo-pattern doctor --verbose to show successful checks."] : [])
  ];
  if (verbose) lines.push("", "Detailed checks", ...groups.filter(({ rows }) => rows.length).flatMap(({ name, rows }) => [safeText(name), ...rows.map((row) => `${row.ok ? "✓" : "✗"} ${safeText(row.label)}`)]));
  printBox("Doctor", lines);
}

export function printDoctor(report) {
  renderDoctor(report);
}

export function printAudit(audit) {
  const warning = style("error", "⚠");
  const rows = [`Target  ${safeText(audit.target)}`, `State   ${safeText(audit.state)}`];
  const findings = audit.findings ?? buildAuditFindings(audit);
  if (findings.length > 0) rows.push("", ...findings.map(({ message }) => `${warning} ${safeText(message)}`));
  printBox("Audit", rows);
}
