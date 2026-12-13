import { createRequire } from "node:module";
import React, { useState } from "react";
import { Box, Text, render, useInput } from "ink";
import BigText from "ink-big-text";
import { EFFORT_LEVELS } from "./prompt.mjs";
import { BYPASS_USER_SCOPE_DISCLOSURE, claudeVersionSupportsUserScope } from "../setup/bypass-permissions.mjs";

const { version } = createRequire(import.meta.url)("../../package.json");

const PIPELINE_OPTIONS = [
  { value: "ecc", label: "ECC", hint: "project-scoped plugin with optional project rules" },
  { value: "gstack", label: "gstack", hint: "project-local at .claude/skills/gstack; requires Git and Bun" },
  { value: "mattpocock-skills", label: "Matt Pocock's Skills", hint: "project-local plugin configuration; run its setup skill manually" }
];
const MODEL_SETTING_NAMES = new Set([
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL"
]);

function usesEcc(pipeline) {
  return pipeline === "ecc" || pipeline === "both";
}

function usesGstack(pipeline) {
  return pipeline === "gstack" || pipeline === "both";
}

function pipelineValues(pipeline, mattPocockSkills = false) {
  const values = pipeline === "both" ? ["ecc", "gstack"] : pipeline === "none" ? [] : [pipeline];
  return mattPocockSkills ? [...values, "mattpocock-skills"] : values;
}

function selectedPipeline(values) {
  if (values.includes("ecc") && values.includes("gstack")) return "both";
  if (values.includes("ecc")) return "ecc";
  if (values.includes("gstack")) return "gstack";
  return "none";
}

function selectedMattPocockSkills(values) {
  return values.includes("mattpocock-skills");
}

function valueForPage(state, page) {
  if (page.id === "pipeline") return pipelineValues(state.setupPipeline, state.mattPocockSkills);
  if (page.id === "mcpServers" || page.id === "lspLanguages") return state[page.id] || [];
  if (page.id === "rules") return state.rules;
  if (page.id === "optionalSkills") return state.optionalSkills;
  if (page.id === "planTuneHooks") return state.planTuneHooks ? "yes" : "no";
  if (page.id === "permission") return state.permissionConfig.bypass;
  if (page.id === "attribution") return state.attributionConfig.mode;
  if (page.id === "effort") return state.effortLevel;
  if (page.id.startsWith("mcp:")) return state.mcpValues[page.name] || "";
  if (page.id.startsWith("local:")) return state.localSettingsEnv[page.name] || "";
  if (page.id === "attributionCommit") return state.attributionConfig.commit || "";
  return state[page.id];
}

function mcpInputs(state, data) {
  return data.mcpInputs(state.mcpServers || []);
}

function options(values) {
  return values.map((value) => typeof value === "string" ? { value, label: value } : value);
}

export function pruneWizardState(state, data) {
  const next = { ...state, rules: [...state.rules], mcpValues: { ...state.mcpValues }, attributionConfig: { ...state.attributionConfig } };
  if (next.retryChoice === "edit" && !["allow", "deny"].includes(next.permissionConfig.bypass)) {
    next.permissionConfig = { bypass: "deny" };
  }
  next.planTuneHooks = usesGstack(next.setupPipeline);
  next.mattPocockSkills = Boolean(next.mattPocockSkills);
  if (usesEcc(next.setupPipeline)) next.applyRules = true;
  if (!next.applyRules) {
    next.ruleMode = "auto";
    next.rules = [];
  }
  const required = new Set(mcpInputs(next, data).map((input) => input.name));
  next.mcpValues = Object.fromEntries(Object.entries(next.mcpValues).filter(([name]) => required.has(name)));
  if (next.attributionConfig.mode !== "custom") delete next.attributionConfig.commit;
  return next;
}

export function wizardPages(state, data) {
  const rulePages = state.applyRules
    ? [
      { id: "ruleMode", title: "Choose ECC rule detection mode", kind: "one", options: options(data.ruleModes) },
      ...(state.ruleMode === "manual" ? [{ id: "rules", title: "Choose ECC rule packs", kind: "many", options: options(data.rules) }] : [])
    ]
    : [];
  const configurationPages = [
    { id: "pipeline", title: "Choose setup workflow", kind: "many", options: PIPELINE_OPTIONS },
    ...(!usesEcc(state.setupPipeline) ? [{ id: "installRules", title: "Install project-local ECC rules & agents?", kind: "one", options: [{ value: false, label: "No" }, { value: true, label: "Yes" }] }] : []),
    ...rulePages,
    { id: "lspLanguages", title: "Install language servers (LSP)", note: "Optional. Missing binaries are installed globally or in the Rust toolchain; plugins are enabled locally.", kind: "many", options: data.lspOptions ?? [] },
    { id: "mcpServers", title: "Choose MCP servers", kind: "many", options: options(data.mcpServers) },
    ...(mcpInputs(state, data).length ? [{ id: "mcpInputs", title: "MCP secret", kind: "mcpInputs", fields: mcpInputs(state, data) }] : []),
    { id: "optionalSkills", title: "Optional external skills", kind: "many", options: options(data.optionalSkills) },
    ...(data.localSettings.some((field) => MODEL_SETTING_NAMES.has(field.name)) ? [{ id: "modelSettings", title: "Configure third-party provider & models", kind: "modelSettings", fields: data.localSettings.filter((field) => MODEL_SETTING_NAMES.has(field.name)) }] : []),
    ...data.localSettings.filter((field) => !MODEL_SETTING_NAMES.has(field.name)).map((field) => ({ id: `local:${field.name}`, name: field.name, title: field.name, kind: "text", mask: field.mask, initial: field.initial, placeholder: field.placeholder, validate: field.validate })),
    { id: "effort", title: "Choose effort level", kind: "one", options: EFFORT_LEVELS.map((value) => ({ value, label: value })) },
    { id: "permission", title: "Allow bypass permissions mode?", note: claudeVersionSupportsUserScope(data.claudeCodeVersion) ? (data.legacyBypass ? `Legacy project bypassPermissions detected; Claude Code v2.1.257+ requires explicit transfer to user settings. ${BYPASS_USER_SCOPE_DISCLOSURE}` : BYPASS_USER_SCOPE_DISCLOSURE) : "Claude Code uses project-scoped bypassPermissions settings.", kind: "one", options: [{ value: "deny", label: "No" }, { value: "allow", label: "Yes" }] },
    { id: "attribution", title: "Commit attribution?", kind: "one", options: [{ value: "off", label: "off" }, { value: "on", label: "on" }, { value: "custom", label: "custom" }] },
    ...(state.attributionConfig.mode === "custom" ? [{ id: "attributionCommit", title: "Custom commit attribution", kind: "text", initial: "Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>", validate: (value) => String(value || "").trim() ? true : "Required" }] : [])
  ];
  return [
    ...(state.migrationChoice === "pending" ? [{ id: "migrationChoice", title: "Run migrate?", kind: "one", options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }] }] : []),
    ...(state.retryChoice === "pending" ? [{ id: "retryChoice", title: "Previous setup did not complete", kind: "one", options: [{ value: "retry", label: "Retry" }, { value: "edit", label: "Edit" }] }] : []),
    ...(state.retryChoice === "retry" ? [] : configurationPages),
    { id: "confirm", title: "Run setup now?", kind: "one", options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] }
  ];
}

export function previousPageIndex(pages, index) {
  return Math.max(0, index - 1);
}

function updatePage(state, page, value, data) {
  let next;
  if (page.id === "pipeline") next = { ...state, setupPipeline: selectedPipeline(value), mattPocockSkills: selectedMattPocockSkills(value) };
  else if (page.id === "installRules") next = { ...state, applyRules: value };
  else if (page.id === "retryChoice") next = { ...state, retryChoice: value };
  else if (page.id === "migrationChoice") next = { ...state, migrationChoice: value };
  else if (page.id === "mcpServers") next = { ...state, mcpServers: value };
  else if (page.id === "ruleMode") next = { ...state, ruleMode: value, rules: value === "manual" ? state.rules : [] };
  else if (page.id === "rules" || page.id === "optionalSkills") next = { ...state, [page.id]: value };
  else if (page.id === "permission") next = { ...state, permissionConfig: { bypass: value } };
  else if (page.id === "attribution") next = { ...state, attributionConfig: { mode: value } };
  else if (page.id === "attributionCommit") next = { ...state, attributionConfig: { ...state.attributionConfig, commit: value } };
  else if (page.id === "effort") next = { ...state, effortLevel: value };
  else if (page.id.startsWith("mcp:")) next = { ...state, mcpValues: { ...state.mcpValues, [page.name]: value } };
  else if (page.id.startsWith("local:")) next = { ...state, localSettingsEnv: { ...state.localSettingsEnv, [page.name]: value } };
  else next = { ...state, [page.id]: value };
  return pruneWizardState(next, data);
}

function pageCursor(page, state) {
  if (page.kind !== "one") return 0;
  return Math.max(0, (page.options || []).findIndex((choice) => choice.value === valueForPage(state, page)));
}

export function nextMenuCursor(index, keyName, length) {
  if (length === 0) return 0;
  if (keyName === "up") return index === 0 ? length - 1 : index - 1;
  if (keyName === "down") return index === length - 1 ? 0 : index + 1;
  return index;
}

export function nextEffortCursor(index, keyName, length) {
  if (keyName === "left") return Math.max(0, index - 1);
  if (keyName === "right") return Math.min(length - 1, index + 1);
  return index;
}

export function effortColor(value) {
  return value === "ultracode" ? "magenta" : "cyan";
}

export function renderEffortOptions(values, active) {
  return values.map((value) => ({
    value,
    label: value === active ? `[${value}]` : value,
    color: value === active ? effortColor(value) : undefined
  }));
}

function display(value, page, cleared) {
  if (!value) return cleared ? " " : page.placeholder || page.initial || " ";
  return page.mask ? "•".repeat([...value].length) : value;
}

function wizardTextValue(saved, field) {
  return saved ?? (field.initial || field.defaultValue || "");
}

function validationError(field, value) {
  const result = field.validate?.(value);
  return result === true || result === undefined ? undefined : result === false ? "Invalid" : result;
}

export function WizardShell({ claudeCodeVersion, children }) {
  return React.createElement(Box, { flexDirection: "column", borderStyle: "round", borderColor: "cyan", paddingX: 1 },
    React.createElement(Box, { alignItems: "flex-start", gap: 2 },
      React.createElement(BigText, { text: "RP", font: "block", colors: ["cyan"] }),
      React.createElement(Box, { flexDirection: "column" },
        React.createElement(Text, { bold: true, color: "cyan" }, `repo-pattern v${version}`),
        claudeCodeVersion ? React.createElement(Text, { dimColor: true }, `Claude Code · ${claudeCodeVersion}`) : null
      )
    ),
    children
  );
}

export function SetupWizard({ initialState, data, done, initialPageId = null }) {
  const [state, setState] = useState(initialState);
  const [pageId, setPageId] = useState(initialPageId);
  const [cursor, setCursor] = useState(() => initialPageId === "effort" ? Math.max(0, EFFORT_LEVELS.indexOf(initialState.effortLevel)) : 0);
  const [mcpFieldIndex, setMcpFieldIndex] = useState(0);
  const [modelFieldIndex, setModelFieldIndex] = useState(0);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");
  const pages = wizardPages(state, data);
  const pageIndex = Math.max(0, pages.findIndex((page) => page.id === pageId));
  const page = pages[pageIndex];
  const renderedChoices = page.options || [];
  const choices = renderedChoices.filter((choice) => !choice.group);
  const isMcp = page.kind === "mcpInputs";
  const grouped = isMcp || page.kind === "modelSettings";
  const fields = grouped ? page.fields : [];
  const fieldIndex = Math.min(isMcp ? mcpFieldIndex : modelFieldIndex, fields.length - 1);
  const setFieldIndex = isMcp ? setMcpFieldIndex : setModelFieldIndex;
  const field = grouped ? fields[fieldIndex] : page;
  const fieldPage = (entry) => grouped ? { id: `${isMcp ? "mcp" : "local"}:${entry.name}`, name: entry.name } : page;
  const savedValue = (entry) => isMcp ? state.mcpValues[entry.name]
    : entry.name ? state.localSettingsEnv[entry.name] : state.attributionConfig.commit;
  const draftValue = (entry) => drafts[fieldPage(entry).id];
  const textValue = (entry) => draftValue(entry) ?? wizardTextValue(savedValue(entry), entry);
  const cleared = (entry) => (draftValue(entry) ?? savedValue(entry)) === "";
  const editingText = grouped || page.kind === "text";
  const current = editingText ? textValue(field) : valueForPage(state, page);
  const selectedValues = Array.isArray(current) ? current : [];
  const effortValue = choices[cursor]?.value || current;
  const goBack = () => {
    const previous = pages[previousPageIndex(pages, pageIndex)];
    setPageId(previous.id); setCursor(pageCursor(previous, state)); setDrafts({}); setError("");
  };

  useInput((input, key) => {
    if (key.ctrl && input === "c") return done(new Error("Setup cancelled."));
    if (key.escape && page.id === "effort") return goBack();
    if (key.escape) return done(new Error("Setup cancelled."));
    if (page.id === "effort" && key.leftArrow) return setCursor((previous) => nextEffortCursor(previous, "left", choices.length));
    if (page.id === "effort" && key.rightArrow) return setCursor((previous) => nextEffortCursor(previous, "right", choices.length));
    if (key.leftArrow) return goBack();
    if (editingText) {
      const id = fieldPage(field).id;
      if (grouped && (key.upArrow || key.downArrow)) {
        const nextIndex = Math.max(0, Math.min(fields.length - 1, fieldIndex + (key.upArrow ? -1 : 1)));
        if (nextIndex !== fieldIndex) { setFieldIndex(nextIndex); setError(""); }
        return;
      }
      if (key.backspace || key.delete) {
        return setDrafts((previous) => {
          const value = previous[id] ?? current;
          return value ? { ...previous, [id]: value.slice(0, -1) } : previous;
        });
      }
      if (key.return) {
        const message = validationError(field, current);
        if (message !== undefined) return setError(message);
        let next = updatePage(state, fieldPage(field), current, data);
        if (grouped && fieldIndex < fields.length - 1) {
          const { [id]: submitted, ...pending } = drafts;
          setState(next); setFieldIndex(fieldIndex + 1); setDrafts(pending); setError(""); return;
        }
        for (const [index, entry] of fields.entries()) {
          if (index === fieldIndex || draftValue(entry) === undefined) continue;
          const value = draftValue(entry);
          const message = validationError(entry, value);
          if (message !== undefined) { setFieldIndex(index); return setError(message); }
          next = updatePage(next, fieldPage(entry), value, data);
        }
        const nextPages = wizardPages(next, data);
        const nextPage = nextPages[Math.min(pageIndex + 1, nextPages.length - 1)];
        setState(next); setPageId(nextPage.id); setCursor(pageCursor(nextPage, next)); setDrafts({}); setError(""); return;
      }
      const firstLine = input.split(/[\r\n]/, 1)[0];
      if (firstLine && !key.ctrl && !key.meta) {
        setDrafts((previous) => ({ ...previous, [id]: (previous[id] ?? "") + firstLine }));
      }
      return;
    }
    if (key.upArrow) return setCursor((previous) => nextMenuCursor(previous, "up", choices.length));
    if (key.downArrow) return setCursor((previous) => nextMenuCursor(previous, "down", choices.length));
    if (page.kind === "many" && input === " ") {
      if (choices.length === 0) return;
      const selected = new Set(selectedValues);
      const value = choices[cursor].value;
      selected.has(value) ? selected.delete(value) : selected.add(value);
      return setState(updatePage(state, page, [...selected], data));
    }
    if (!key.return) return;
    if (page.kind === "one" && choices.length === 0) return setError("No options available.");
    const value = page.kind === "many" ? selectedValues : page.id === "effort" ? effortValue : choices[cursor].value;
    if (page.id === "migrationChoice" && value === "no") return done(new Error("Setup cancelled."));
    if (page.id === "confirm") return value === "yes" ? done(state) : done(new Error("Setup cancelled."));
    const next = updatePage(state, page, value, data);
    const nextPages = wizardPages(next, data);
    const nextPage = nextPages[Math.min(pageIndex + 1, nextPages.length - 1)];
    setState(next); setPageId(nextPage.id); setCursor(pageCursor(nextPage, next)); setError("");
  });

  return React.createElement(WizardShell, { claudeCodeVersion: data.claudeCodeVersion },
    React.createElement(Text, { bold: true, color: "cyan" }, `Step ${pageIndex + 1} of ${pages.length}`),
    React.createElement(Text, null, page.title),
    page.note ? React.createElement(Text, { dimColor: true }, page.note) : null,
    React.createElement(Text, null, " "),
    page.kind === "text"
      ? React.createElement(Text, { color: current ? "green" : page.placeholder ? "gray" : undefined }, `› ${display(current, page, cleared(page))}`)
      : isMcp
        ? React.createElement(Box, { flexDirection: "column" }, ...fields.flatMap((field, index) => {
          const value = textValue(field);
          const isActive = index === fieldIndex;
          const [server, name] = field.label.split(/:\s*/, 2);
          const color = isActive ? "cyan" : undefined;
          const configured = Boolean(savedValue(field)) && draftValue(field) === undefined;
          const shownValue = display(value, { ...field, mask: configured || field.kind === "secret", placeholder: field.placeholder || field.defaultValue }, cleared(field));
          const isPlaceholder = !value && !cleared(field) && Boolean(field.placeholder || field.defaultValue);
          return [
            React.createElement(Text, { key: `${field.name}:server` }, `  ${server}:`),
            React.createElement(Text, { key: `${field.name}:name`, color, dimColor: !isActive },
              `${isActive ? "›" : " "} ${name}: `,
              React.createElement(Text, { color: isPlaceholder ? "gray" : value ? "green" : undefined }, shownValue)
            ),
            index < fields.length - 1 ? React.createElement(Text, { key: `${field.name}:gap` }, " ") : null
          ];
        }))
        : page.kind === "modelSettings"
          ? React.createElement(Box, { flexDirection: "column" }, ...fields.flatMap((field, index) => {
            const value = textValue(field);
            const isActive = index === fieldIndex;
            const color = isActive ? "cyan" : undefined;
            const shownValue = display(value, field, cleared(field));
            const isPlaceholder = value === field.placeholder;
            return [
              React.createElement(Text, { key: `${field.name}:label`, color, dimColor: !isActive }, `${isActive ? "›" : " "} ${field.name}:`),
              React.createElement(Text, { key: `${field.name}:value` }, "  ", React.createElement(Text, { color: isPlaceholder ? "gray" : value ? "green" : undefined }, shownValue)),
              index < fields.length - 1 ? React.createElement(Text, { key: `${field.name}:gap` }, " ") : null
            ];
          }))
      : page.id === "effort"
        ? React.createElement(Box, null, ...renderEffortOptions(choices.map((choice) => choice.value), effortValue).map((choice) => React.createElement(Text, { key: choice.value, color: choice.color, dimColor: !choice.color }, `${choice.label}  `)))
        : React.createElement(Box, { flexDirection: "column" },
          ...renderedChoices.map((choice) => {
            if (choice.group) return React.createElement(Text, { key: `group:${choice.label}`, bold: true, dimColor: true }, `  ${choice.label}`);
            const index = choices.indexOf(choice);
            return React.createElement(
              Box,
              { key: String(choice.value) },
              React.createElement(Text, { color: index === cursor ? "cyan" : undefined }, `${index === cursor ? "›" : " "} ${page.kind === "many" ? (selectedValues.includes(choice.value) ? "◉" : "○") : " "} ${choice.label}${choice.hint ? ` — ${choice.hint}` : ""}`)
            );
          })
        ),
    error ? React.createElement(Box, { marginTop: 1 }, React.createElement(Text, { color: "red" }, error)) : null,
    React.createElement(Text, null, " "),
    React.createElement(Text, { dimColor: true }, page.id === "effort"
      ? "←/→ move · Enter next · Esc back · Ctrl+C cancel"
      : `${pageIndex ? "← Back · " : ""}${page.kind === "mcpInputs" || page.kind === "modelSettings" ? "↑/↓ move field · Enter next value" : page.kind === "text" ? "Enter next" : `↑/↓ move${page.kind === "many" ? " · Space toggle" : ""} · Enter next`} · Esc cancel`)
  );
}

export function runSetupWizard(initialState, data, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    let instance;
    let settled = false;
    const close = () => instance?.unmount();
    const done = (result) => {
      if (settled) return;
      settled = true;
      if (result instanceof Error) {
        close();
        reject(result);
      } else resolve({ state: result, controller: {
        renderProgress(children) {
          instance?.rerender(React.createElement(WizardShell, { claudeCodeVersion: data.claudeCodeVersion }, children));
        },
        close
      } });
    };
    try {
      instance = render(React.createElement(SetupWizard, { initialState, data, done }), { stdin: input, stdout: output, exitOnCtrlC: false });
    } catch (error) {
      done(error);
    }
  });
}
