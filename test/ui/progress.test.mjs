import assert from "node:assert/strict";
import { createProgressReporter, createSetupProgress } from "../../src/ui/progress.mjs";
import { test } from "node:test";
import { render } from "ink-testing-library";

test("interactive setup summary renders all project pattern rows without duplicate keys", (t) => {
  // protects=terminal summary continuation rows; fails_when=React warns about duplicate keys or an action is missing; no_claim=bundle installation.
  const actions = [
    "install .claude/skills/nextjs-pattern",
    "install .claude/skills/shadcn",
    "install .claude/rules/nextjs-pattern",
    "install .claude/rules/shadcn",
    "install .claude/skills/rust-web-service-pattern",
    "install .claude/rules/rust-web-service"
  ];
  const summary = actions.map((action, index) => [index === 0 ? "Project patterns" : "", action]);
  const views = [];
  const progress = createSetupProgress([{ id: "setup", label: "Setup" }], {
    interactive: true,
    ansi: true,
    renderProgress: (view) => views.push(view)
  });

  progress.complete({ summary });
  const errors = t.mock.method(console, "error", () => {});
  const view = render(views.at(-1));
  try {
    const frame = view.lastFrame();
    assert.ok(frame.includes("Project patterns"));
    for (const action of actions) assert.ok(frame.includes(action), `Missing summary action: ${action}`);
    const duplicateKeys = errors.mock.calls.filter(({ arguments: [message] }) =>
      String(message).includes("Encountered two children with the same key"));
    assert.equal(duplicateKeys.length, 0, "Summary rows must not trigger duplicate React keys");
  } finally {
    view.unmount();
  }
});

test("progress presentation preserves durable and setup progress contracts", async () => {
  // protects=progress percentages, operation ordering, completion, failure, and empty-plan behavior; fails_when=durable lines or terminal percentages change; no_claim=ANSI rendering or live terminal capability.
  await runProgressChecks();
});

test("setup operation failure preserves progress and prevents successful completion", () => {
  // protects=operation failure propagation and terminal state; fails_when=late updates or completion erase failure; no_claim=interactive rendering.
  const lines = [];
  const progress = createSetupProgress([{ id: "copy", label: "Copy", weight: 1 }], { write: (line) => lines.push(line) });
  const operation = progress.beginOperation({ id: "copy", label: "Copy", totalUnits: 4 });
  const initial = operation.state;
  operation.update({ completedUnits: 2 });
  assert.equal(initial.percent, 0);
  assert.equal(operation.percent, 50);
  operation.fail({ detail: "copy failed" });
  const failed = operation.state;
  const failedSetup = { ...progress.operations.get("setup") };
  const failedLines = [...lines];

  operation.update({ completedUnits: 4, detail: "stale" });
  operation.complete({ detail: "completed" });
  progress.complete();

  assert.equal(failed.failed, true);
  assert.equal(failed.completed, false);
  assert.equal(failed.detail, "copy failed");
  assert.equal(operation.percent, 50);
  assert.deepEqual(operation.state, failed);
  assert.equal(failedSetup.failed, true);
  assert.equal(failedSetup.completed, false);
  assert.equal(failedSetup.detail, "copy failed");
  assert.deepEqual(progress.operations.get("setup"), failedSetup);
  assert.deepEqual(lines, failedLines);
});

test("interactive operation failure stops its group and setup without reporting success", () => {
  // protects=interactive failure propagation and state snapshots; fails_when=operation failure leaves groups running or completion replaces failure; no_claim=physical TTY or ANSI bytes.
  const views = [];
  const progress = createSetupProgress([{ id: "ecc-sync", label: "Copy ECC", weight: 1 }], {
    interactive: true,
    ansi: true,
    renderProgress: (view) => views.push(view)
  });
  const operation = progress.beginOperation({ id: "ecc-sync", label: "Copy ECC", totalUnits: 4 });
  assert.equal(operation.percent, 0);
  const initial = operation.state;
  operation.update({ completedUnits: 2 });
  assert.equal(initial.completedUnits, undefined);
  assert.equal(operation.percent, 50);
  assert.equal(operation.state.completedUnits, 2);
  const rendersBeforeFailure = views.length;
  operation.fail();
  assert.ok(views.length > rendersBeforeFailure, "failure must render updated groups");
  const failedGroups = views.at(-1).props.groups.map((group) => ({ ...group }));
  const failed = operation.state;
  const renderedCount = views.length;
  operation.fail();
  operation.complete();
  progress.complete();

  assert.equal(failed.failed, true);
  assert.equal(failed.completed, false);
  assert.equal(operation.percent, 50);
  assert.deepEqual(operation.state, failed);
  assert.equal(views.length, renderedCount);
  for (const id of ["components", "setup"]) {
    const group = failedGroups.find((entry) => entry.id === id);
    assert.equal(group.failed, true);
    assert.equal(group.stopped, true);
    assert.equal(group.detail, id === "components" ? "Copy ECC failed" : "failed");
  }
});

export async function runProgressChecks() {
  const durable = [];
  const reporter = createProgressReporter({ write: (line) => durable.push(line) });
  const operation = reporter.beginOperation({ id: "clone", label: "Downloading gstack", totalUnits: 4, unitLabel: "files", weight: 2, detail: "Starting" });
  operation.update({ completedUnits: -2, detail: "Starting" });
  operation.update({ completedUnits: 2, detail: "Receiving objects" });
  operation.update({ completedUnits: 1, detail: "stale" });
  operation.complete({ detail: "completed" });
  assert.deepEqual(durable, [
    "Downloading gstack 0% · Starting",
    "Downloading gstack 25% · Receiving objects",
    "Downloading gstack 50% · Receiving objects",
    "Downloading gstack 100% · completed"
  ]);
  assert.equal(operation.percent, 100);

  const completeAfterUpdate = [];
  const completeAfterUpdateReporter = createProgressReporter({ write: (line) => completeAfterUpdate.push(line) });
  const completeAfterUpdateOperation = completeAfterUpdateReporter.beginOperation({ id: "copy", label: "Copying files", totalUnits: 1 });
  completeAfterUpdateOperation.update({ completedUnits: 1, detail: "1/1 files" });
  completeAfterUpdateOperation.complete({ detail: "completed" });
  assert.deepEqual(completeAfterUpdate, [
    "Copying files 0%",
    "Copying files 25% · 1/1 files",
    "Copying files 50% · 1/1 files",
    "Copying files 75% · 1/1 files",
    "Copying files 100% · completed"
  ]);

  const failed = [];
  const failureReporter = createProgressReporter({ write: (line) => failed.push(line) });
  const failedOperation = failureReporter.beginOperation({ id: "copy", label: "Copying skill", totalUnits: 4 });
  failedOperation.update({ completedUnits: 3, detail: "3/4 files" });
  failedOperation.fail({ detail: "failed" });
  assert.deepEqual(failed, ["Copying skill 0%", "Copying skill 25% · 3/4 files", "Copying skill 50% · 3/4 files", "Copying skill 75% · 3/4 files", "Copying skill 75% · failed"]);
  assert.equal(failedOperation.percent, 75);

  assert.equal(createSetupProgress([], { write: () => {} }), null);

  // IR-5: protects=progress and report callbacks each complete once when progress completes first; fails_when=completion ordering duplicates or hides the final report; no_claim=concurrent execution safety beyond this callback case.
  const progressFirst = [];
  const progressFirstEvents = [];
  const progressFirstReporter = createProgressReporter({ write: (line) => progressFirst.push(line) });
  const progressFirstOperation = progressFirstReporter.beginOperation({ id: "report", label: "Report", totalUnits: 1 });
  const onProgressComplete = (detail) => {
    const wasCompleted = progressFirstOperation.state.completed;
    progressFirstOperation.complete({ detail });
    if (!wasCompleted && progressFirstOperation.state.completed) progressFirstEvents.push("progress");
  };
  const onReportComplete = () => progressFirstEvents.push("report");
  onProgressComplete("completed");
  onReportComplete();
  onProgressComplete("stale");
  assert.deepEqual(progressFirstEvents, ["progress", "report"]);
  assert.deepEqual(progressFirst, ["Report 0%", "Report 100% · completed"]);
  assert.equal(progressFirstOperation.state.detail, "completed");
  assert.equal(progressFirstOperation.state.completed, true);

  // IR-6: protects=report authority when report completes first and stale progress cannot overwrite final status; fails_when=stale progress overwrites final status or duplicates completion; no_claim=renderer bytes.
  const reportFirst = [];
  const reportFirstEvents = [];
  const reportFirstReporter = createProgressReporter({ write: (line) => reportFirst.push(line) });
  const reportFirstOperation = reportFirstReporter.beginOperation({ id: "report", label: "Report", totalUnits: 1 });
  const onAuthoritativeReport = (detail) => {
    const wasCompleted = reportFirstOperation.state.completed;
    reportFirstOperation.complete({ detail });
    if (!wasCompleted && reportFirstOperation.state.completed) reportFirstEvents.push("report");
  };
  const onStaleProgress = (detail) => {
    reportFirstEvents.push("progress");
    reportFirstOperation.update({ completedUnits: 0, detail });
  };
  onAuthoritativeReport("authoritative");
  onStaleProgress("stale progress");
  assert.deepEqual(reportFirstEvents, ["report", "progress"]);
  assert.deepEqual(reportFirst, ["Report 0%", "Report 100% · authoritative"]);
  assert.equal(reportFirstOperation.state.detail, "authoritative");
  assert.equal(reportFirstOperation.state.completed, true);
}

test("durable progress handles zero totals, skips, unknown IDs, and terminal duplicates", () => {
  const lines = [];
  const progress = createSetupProgress([
    { id: "zero", label: "Zero", totalUnits: 0, weight: 1 },
    { id: "skipped", label: "Skipped", totalUnits: 4, weight: 1 }
  ], { write: (line) => lines.push(line) });

  assert.equal(progress.skipOperation("unknown"), undefined);
  progress.skipOperation("skipped");
  const skipped = progress.operations.get("skipped");
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.percent, 100);
  progress.skipOperation("skipped");

  const operation = progress.beginOperation({ id: "zero", label: "Zero", totalUnits: 0 });
  operation.update({ completedUnits: 3, detail: "zero total" });
  operation.complete({ detail: "done" });
  operation.complete({ detail: "stale" });
  operation.fail({ detail: "late failure" });

  assert.equal(operation.percent, 100);
  assert.equal(operation.state.completed, true);
  assert.equal(operation.state.detail, "done");
  assert.deepEqual(lines, [
    "Setup 0% · preparing resources",
    "Skipped 100% · skipped",
    "Setup 25% · preparing resources",
    "Setup 50% · preparing resources",
    "Zero 0%",
    "Zero 100% · done",
    "Setup 99% · Zero",
    "Setup 99% · Zero"
  ]);
});

test("interactive progress manages groups and ignores unknown or terminal operations", () => {
  const views = [];
  const progress = createSetupProgress([
    { id: "skill-copy-one", label: "Copy skill", totalUnits: 2 },
    { id: "skill-copy-two", label: "Skip skill", totalUnits: 2 },
    { id: "setup-task", label: "Setup task", totalUnits: 1 }
  ], { interactive: true, ansi: true, hasExtendedSkills: true, renderProgress: (view) => views.push(view) });

  progress.beginGroup("components");
  progress.beginGroup("unknown");
  const skill = progress.beginOperation({ id: "skill-copy-one", label: "Copy skill", totalUnits: 2 });
  skill.update({ completedUnits: 1 });
  skill.complete();
  skill.complete();
  progress.skipOperation("unknown");
  progress.skipOperation("skill-copy-two");
  progress.skipOperation("skill-copy-one");
  progress.completeGroup("skills");
  progress.completeGroup("skills");

  const setup = progress.beginOperation({ id: "setup-task", label: "Setup task", totalUnits: 0 });
  setup.complete();
  progress.complete({ detail: "all done", summary: [["Count", "2"]] });

  assert.ok(views.length > 0);
  const finalView = views.at(-1);
  assert.equal(finalView.props.summary[0][0], "Count");
  assert.equal(finalView.props.summary[0][1], "2");
  assert.equal(finalView.props.groups.every((group) => group.stopped), true);
});

test("interactive group failure stops managed groups and preserves terminal state", () => {
  const views = [];
  const progress = createSetupProgress(
    [{ id: "ecc-cache", label: "Cache", totalUnits: 1 }],
    { interactive: true, ansi: true, renderProgress: (view) => views.push(view) }
  );

  progress.beginGroup("components");
  progress.failGroup("components", "cache");
  progress.failGroup("components", "late");
  progress.fail();
  progress.fail();

  const finalView = views.at(-1);
  const components = finalView.props.groups.find((group) => group.id === "components");
  const setup = finalView.props.groups.find((group) => group.id === "setup");
  assert.deepEqual({ stopped: components.stopped, failed: components.failed, detail: components.detail }, {
    stopped: true,
    failed: true,
    detail: "cache failed"
  });
  assert.deepEqual({ stopped: setup.stopped, failed: setup.failed, detail: setup.detail }, {
    stopped: true,
    failed: true,
    detail: "failed"
  });
});
