const elements = {
  connectionForm: document.querySelector("#connection-form"),
  tokenInput: document.querySelector("#token-input"),
  disconnectButton: document.querySelector("#disconnect-button"),
  connectionStatus: document.querySelector("#connection-status"),
  subscriptionStatus: document.querySelector("#subscription-status"),
  scenarioName: document.querySelector("#scenario-name"),
  modelProfile: document.querySelector("#model-profile"),
  modelValidation: document.querySelector("#model-validation"),
  modelSources: document.querySelector("#model-sources"),
  workbenchButton: document.querySelector("#workbench-button"),
  workbenchDialog: document.querySelector("#diagnostic-workbench"),
  workbenchCloseButton: document.querySelector("#workbench-close-button"),
  workbenchTabs: Array.from(document.querySelectorAll("[data-document-kind]")),
  workbenchState: document.querySelector("#workbench-state"),
  workbenchKind: document.querySelector("#workbench-kind"),
  workbenchVersion: document.querySelector("#workbench-version"),
  workbenchSize: document.querySelector("#workbench-size"),
  workbenchOutline: document.querySelector("#workbench-outline"),
  workbenchValidation: document.querySelector("#workbench-validation"),
  workbenchSha: document.querySelector("#workbench-sha"),
  workbenchEditor: document.querySelector("#workbench-editor"),
  workbenchMessage: document.querySelector("#workbench-message"),
  workbenchReloadButton: document.querySelector("#workbench-reload-button"),
  workbenchValidateButton: document.querySelector("#workbench-validate-button"),
  workbenchSaveButton: document.querySelector("#workbench-save-button"),
  revision: document.querySelector("#scenario-revision"),
  simulatorTime: document.querySelector("#simulator-time"),
  refreshButton: document.querySelector("#refresh-button"),
  resetButton: document.querySelector("#reset-button"),
  componentCount: document.querySelector("#component-count"),
  componentList: document.querySelector("#component-list"),
  componentDetail: document.querySelector("#component-detail"),
  componentOverview: document.querySelector("#component-overview"),
  activityLog: document.querySelector("#activity-log"),
  clearLogButton: document.querySelector("#clear-log-button"),
  announcer: document.querySelector("#announcer"),
};

const model = {
  snapshot: null,
  selectedComponentId: null,
  selectedSignalResourceId: null,
  historyItems: [],
  historyKey: null,
  openControlDrawers: [],
  controlDrafts: {},
  activities: [],
  connected: false,
  executionPollTimer: null,
  eventPollTimer: null,
  eventPollGeneration: null,
  eventPollAbortController: null,
  subscriptionGeneration: 0,
  subscription: null,
  workbench: {
    activeKind: "odx",
    documents: { odx: null, otx: null },
    busy: false,
    message: null,
    available: false,
  },
};

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function valueKind(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function formatValue(value) {
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value, null, 2);
  }
  return String(value);
}

function formatDisplayValue(value) {
  if (typeof value === "number") {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(value);
  }
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return formatValue(value);
}

function formatTime(timestamp) {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return String(timestamp);
  return date.toLocaleTimeString(undefined, {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: 3,
  });
}

function announce(message) {
  elements.announcer.textContent = "";
  window.setTimeout(() => {
    elements.announcer.textContent = message;
  }, 10);
}

function setConnectionStatus(state, text) {
  const dotClass =
    state === "connected"
      ? "status-connected"
      : state === "error"
        ? "status-error"
        : "status-idle";
  elements.connectionStatus.innerHTML = `
    <span class="status-dot ${dotClass}" aria-hidden="true"></span>
    <span>${escapeHtml(text)}</span>
  `;
}

function setSubscriptionStatus(text, state = "idle") {
  elements.subscriptionStatus.textContent = text;
  elements.subscriptionStatus.dataset.state = state;
}

function renderDiagnosticProvenance(readiness) {
  const diagnosticModel = readiness?.diagnosticModel;
  model.workbench.available = Boolean(
    readiness?.backend === "odx-otx-import" && diagnosticModel,
  );
  elements.workbenchButton.disabled =
    !model.connected || !model.workbench.available;
  const profile =
    typeof diagnosticModel?.profile === "string"
      ? diagnosticModel.profile
      : readiness?.backend === "scenario"
        ? "scenario model"
        : "model metadata unavailable";
  const validation =
    typeof diagnosticModel?.validation === "string"
      ? diagnosticModel.validation
      : "unverified";
  const sources = Array.isArray(diagnosticModel?.sources)
    ? diagnosticModel.sources.filter(
        (source) =>
          source &&
          typeof source.kind === "string" &&
          typeof source.version === "string" &&
          typeof source.sha256 === "string",
      )
    : [];

  elements.modelProfile.textContent = profile;
  elements.modelValidation.textContent = `${validation} / experimental`;
  elements.modelSources.textContent =
    sources.length === 0
      ? "ODX / OTX source fingerprints unavailable"
      : sources
          .map(
            (source) =>
              `${source.kind.toUpperCase()} ${source.version} #${source.sha256.slice(0, 8)}`,
          )
          .join(" · ");
  elements.modelSources.title = sources
    .map((source) => `${source.kind.toUpperCase()} ${source.version} sha256:${source.sha256}`)
    .join("\n");
}

async function loadDiagnosticProvenance() {
  try {
    const result = await apiRequest("GET", "/readyz", { record: false });
    renderDiagnosticProvenance(result.body);
  } catch {
    renderDiagnosticProvenance(null);
  }
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`;
}

function normalizeDocumentValidation(value) {
  const errors = Array.isArray(value?.errors)
    ? value.errors.map((error) => ({
        scope: typeof error?.scope === "string" ? error.scope : "document",
        message:
          typeof error?.message === "string" ? error.message : String(error),
      }))
    : [];
  const documentValid = value?.documentValid === true;
  const projectValid = value?.projectValid === true;
  return {
    documentValid,
    projectValid,
    valid:
      typeof value?.valid === "boolean"
        ? value.valid
        : documentValid && projectValid,
    validationLevel:
      typeof value?.validationLevel === "string"
        ? value.validationLevel
        : "metadata-subset",
    officialXsdValidated: value?.officialXsdValidated === true,
    errors,
  };
}

function normalizeDiagnosticDocument(value, fallbackKind) {
  const document = value?.document ?? value ?? {};
  const source = typeof document.source === "string" ? document.source : "";
  return {
    kind: document.kind === "otx" ? "otx" : fallbackKind,
    fileName:
      typeof document.fileName === "string"
        ? document.fileName
        : `${fallbackKind}.xml`,
    source,
    sha256: typeof document.sha256 === "string" ? document.sha256 : "",
    sizeBytes:
      typeof document.sizeBytes === "number"
        ? document.sizeBytes
        : new Blob([source]).size,
    version: typeof document.version === "string" ? document.version : "—",
    profile: typeof document.profile === "string" ? document.profile : "—",
    outline: document.outline ?? null,
    validation: normalizeDocumentValidation(document.validation),
    runtimeApplied: document.runtimeApplied === true,
    requiresRestart: document.requiresRestart !== false,
    backupFileName:
      typeof document.backupFileName === "string"
        ? document.backupFileName
        : null,
  };
}

function createEditorDocument(value, kind) {
  const document = normalizeDiagnosticDocument(value, kind);
  return {
    ...document,
    draftSource: document.source,
    draftValidation: document.validation,
    validatedSource: document.validation.valid ? document.source : null,
    message: `${document.fileName} loaded with ${document.validation.validationLevel} validation.`,
  };
}

function directXmlChildText(element, localName) {
  const child = Array.from(element?.children ?? []).find(
    (candidate) => candidate.localName === localName,
  );
  return child?.textContent?.trim() ?? "";
}

function xmlStructure(source, kind) {
  const document = new DOMParser().parseFromString(source, "application/xml");
  const parserError = document.querySelector("parsererror");
  if (parserError) {
    return { error: parserError.textContent?.trim() || "XML is not well formed" };
  }
  const root = document.documentElement;
  if (!root) return { error: "XML root element is missing" };

  if (kind === "odx") {
    const variants = Array.from(document.getElementsByTagName("BASE-VARIANT"));
    return {
      root: root.localName,
      detail: `model ${root.getAttribute("MODEL-VERSION") || "—"}`,
      groups: variants.map((variant) => ({
        name:
          directXmlChildText(variant, "SHORT-NAME") ||
          variant.getAttribute("ID") ||
          "Unnamed variant",
        id: variant.getAttribute("ID") || "—",
        detail: `${variant.getElementsByTagName("DATA-OBJECT-PROP").length} DOP · ${variant.getElementsByTagName("DIAG-SERVICE").length} services · ${variant.getElementsByTagName("DTC").length} DTC`,
      })),
      emptyLabel: "No BASE-VARIANT elements",
    };
  }

  const procedures = Array.from(document.getElementsByTagName("procedure"));
  return {
    root: root.localName,
    detail: `${root.getAttribute("package") || "package —"} · version ${root.getAttribute("version") || "—"}`,
    groups: procedures.map((procedure) => ({
      name: procedure.getAttribute("name") || "Unnamed procedure",
      id: procedure.getAttribute("id") || "—",
      detail: `${procedure.getAttribute("visibility") || "visibility —"} · ${procedure.getElementsByTagName("flow").length} flow`,
    })),
    emptyLabel: "No procedure elements",
  };
}

function renderWorkbenchOutline(document) {
  const structure = xmlStructure(document.draftSource, document.kind);
  if (structure.error) {
    elements.workbenchOutline.innerHTML = `
      <p class="validation-error">${escapeHtml(structure.error)}</p>
    `;
    return;
  }
  const children = structure.groups.length
    ? `<ul>${structure.groups
        .map(
          (item) => `
            <li>
              <strong>${escapeHtml(item.name)}</strong>
              <code>${escapeHtml(item.id)}</code>
              <span>${escapeHtml(item.detail)}</span>
            </li>
          `,
        )
        .join("")}</ul>`
    : `<p class="empty-copy">${escapeHtml(structure.emptyLabel)}</p>`;
  elements.workbenchOutline.innerHTML = `
    <div class="outline-root">
      <strong>&lt;${escapeHtml(structure.root)}&gt;</strong>
      <span>${escapeHtml(structure.detail)}</span>
    </div>
    ${children}
  `;
}

function renderWorkbenchValidation(document) {
  const validation = document.draftValidation;
  if (!validation) {
    elements.workbenchValidation.innerHTML = `
      <p class="validation-pending">Draft changed. Run metadata-subset validation before saving.</p>
    `;
    return;
  }
  const errors = validation.errors.length
    ? `<ul>${validation.errors
        .map(
          (error) => `
            <li><strong>${escapeHtml(error.scope)}</strong> ${escapeHtml(error.message)}</li>
          `,
        )
        .join("")}</ul>`
    : '<p class="validation-clear">No subset validation errors.</p>';
  elements.workbenchValidation.innerHTML = `
    <div class="validation-badges">
      <span class="validation-badge ${validation.documentValid ? "is-valid" : "is-invalid"}">
        Document ${validation.documentValid ? "valid" : "invalid"}
      </span>
      <span class="validation-badge ${validation.projectValid ? "is-valid" : "is-invalid"}">
        Project ${validation.projectValid ? "valid" : "invalid"}
      </span>
      <span class="validation-badge is-subset">${escapeHtml(validation.validationLevel)}</span>
    </div>
    <p class="xsd-status">Official XSD: ${validation.officialXsdValidated ? "validated" : "not validated"}</p>
    ${errors}
  `;
}

function workbenchDocument() {
  return model.workbench.documents[model.workbench.activeKind];
}

function workbenchIsDirty(document = workbenchDocument()) {
  return Boolean(document && document.draftSource !== document.source);
}

function renderWorkbench(options = {}) {
  const kind = model.workbench.activeKind;
  const document = workbenchDocument();
  const available = model.connected && model.workbench.available;
  const dirty = workbenchIsDirty(document);
  const draftValidated = Boolean(
    document?.draftValidation?.valid &&
      document.validatedSource === document.draftSource,
  );

  for (const tab of elements.workbenchTabs) {
    const active = tab.dataset.documentKind === kind;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  elements.workbenchKind.textContent = kind.toUpperCase();
  elements.workbenchVersion.textContent = `version ${document?.version ?? "—"}`;
  elements.workbenchSize.textContent = formatBytes(
    document ? new Blob([document.draftSource]).size : 0,
  );
  elements.workbenchSha.textContent = document?.sha256
    ? `sha256: ${document.sha256.slice(0, 12)}…`
    : "sha256: —";
  elements.workbenchSha.title = document?.sha256
    ? `Source SHA-256: ${document.sha256}`
    : "Source SHA-256 unavailable";

  if (options.syncEditor === true) {
    elements.workbenchEditor.value = document?.draftSource ?? "";
  }
  elements.workbenchEditor.disabled = !available || !document || model.workbench.busy;
  elements.workbenchReloadButton.disabled = !available || !document || model.workbench.busy;
  elements.workbenchValidateButton.disabled = !available || !document || model.workbench.busy;
  elements.workbenchSaveButton.disabled =
    !available || !document || model.workbench.busy || !dirty || !draftValidated;

  let state = "idle";
  let stateLabel = "Not loaded";
  if (model.workbench.busy) {
    state = "busy";
    stateLabel = "Working…";
  } else if (document?.draftValidation && !document.draftValidation.valid) {
    state = "error";
    stateLabel = "Invalid draft";
  } else if (dirty && draftValidated) {
    state = "valid";
    stateLabel = "Validated draft";
  } else if (dirty) {
    state = "dirty";
    stateLabel = "Draft changed";
  } else if (document) {
    state = document.validation.valid ? "valid" : "error";
    stateLabel = document.validation.valid ? "Source valid" : "Source invalid";
  }
  elements.workbenchState.dataset.state = state;
  elements.workbenchState.textContent = stateLabel;
  elements.workbenchMessage.textContent =
    document?.message ??
    model.workbench.message ??
    "Select a diagnostic document to inspect.";

  if (document) {
    renderWorkbenchOutline(document);
    renderWorkbenchValidation(document);
  } else {
    elements.workbenchOutline.innerHTML =
      '<p class="empty-copy">Document has not been loaded.</p>';
    elements.workbenchValidation.innerHTML =
      '<p class="empty-copy">Validation has not run.</p>';
  }
}

async function loadWorkbenchDocument(kind, options = {}) {
  const result = await apiRequest(
    "GET",
    `/simulator/api/diagnostic-documents/${encodeURIComponent(kind)}`,
  );
  const document = createEditorDocument(result.body, kind);
  model.workbench.message = null;
  if (options.message) document.message = options.message;
  model.workbench.documents[kind] = document;
  if (model.workbench.activeKind === kind) {
    renderWorkbench({ syncEditor: true });
  }
  return document;
}

async function runWorkbenchTask(button, task) {
  model.workbench.busy = true;
  button?.setAttribute("aria-busy", "true");
  renderWorkbench();
  try {
    await task();
  } catch (error) {
    const document = workbenchDocument();
    if (document) {
      document.message =
        error instanceof ApiError
          ? `${error.code}: ${error.message}`
          : error.message;
    } else {
      model.workbench.message =
        error instanceof ApiError
          ? `${error.code}: ${error.message}`
          : error.message;
    }
    if (error instanceof ApiError && error.status === 401) handleError(error);
    announce(error.message);
  } finally {
    model.workbench.busy = false;
    button?.removeAttribute("aria-busy");
    renderWorkbench();
  }
}

async function selectWorkbenchKind(kind) {
  if (kind !== "odx" && kind !== "otx") return;
  model.workbench.activeKind = kind;
  const document = workbenchDocument();
  renderWorkbench({ syncEditor: true });
  if (!document) {
    await runWorkbenchTask(
      elements.workbenchTabs.find((tab) => tab.dataset.documentKind === kind),
      () => loadWorkbenchDocument(kind),
    );
  }
}

function closeWorkbench() {
  const hasDirtyDocument = Object.values(model.workbench.documents).some(
    (document) => workbenchIsDirty(document),
  );
  if (
    hasDirtyDocument &&
    !window.confirm("Close the workbench and discard unsaved ODX/OTX drafts?")
  ) {
    return false;
  }
  elements.workbenchDialog.close();
  model.workbench.documents = { odx: null, otx: null };
  model.workbench.message = null;
  renderWorkbench({ syncEditor: true });
  return true;
}

function recordActivity(method, path, status, duration, detail = "") {
  model.activities.unshift({
    method,
    path,
    status,
    duration,
    detail,
    id: `${Date.now()}-${Math.random()}`,
  });
  model.activities = model.activities.slice(0, 60);
  renderActivity();
}

function renderActivity() {
  if (model.activities.length === 0) {
    elements.activityLog.innerHTML =
      '<li class="empty-copy">Requests, samples, and experiment changes appear here.</li>';
    return;
  }

  elements.activityLog.innerHTML = model.activities
    .map((item) => {
      const numericStatus = Number(item.status);
      const ok = Number.isFinite(numericStatus) && numericStatus >= 200 && numericStatus < 400;
      return `
        <li class="activity-item ${ok ? "activity-ok" : "activity-fail"}">
          <span class="activity-method">${escapeHtml(item.method)}</span>
          <span class="activity-path" title="${escapeHtml(item.path)}">${escapeHtml(item.path)}</span>
          <span class="activity-status">${escapeHtml(item.status)} · ${escapeHtml(item.duration)}ms</span>
          ${item.detail ? `<span class="activity-detail">${escapeHtml(item.detail)}</span>` : ""}
        </li>
      `;
    })
    .join("");
}

async function apiRequest(method, path, options = {}) {
  const started = performance.now();
  const headers = { accept: "application/json" };
  const token = elements.tokenInput.value.trim();
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";

  let response;
  let body;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      keepalive: options.keepalive === true,
      signal: options.signal,
    });
    const text = await response.text();
    body = text ? JSON.parse(text) : null;
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    const duration = Math.round(performance.now() - started);
    if (options.record !== false) {
      recordActivity(method, path, "NET", duration, error.message);
    }
    throw new ApiError("The simulator server is unreachable", 0, "network_error");
  }

  const duration = Math.round(performance.now() - started);
  const detail = response.ok ? "" : body?.error?.code || response.statusText;
  if (options.record !== false) {
    recordActivity(method, path, response.status, duration, detail);
  }

  if (!response.ok) {
    throw new ApiError(
      body?.error?.message || `Request failed with HTTP ${response.status}`,
      response.status,
      body?.error?.code || "request_failed",
    );
  }

  return { body, response };
}

function selectedEntity() {
  return model.snapshot?.entities.find(
    (entity) => entity.id === model.selectedComponentId,
  );
}

function ensureSignalSelection() {
  const entity = selectedEntity();
  const numericResources = entity?.data.filter((resource) => typeof resource.value === "number") ?? [];
  const stillAvailable = numericResources.some(
    (resource) => resource.id === model.selectedSignalResourceId,
  );
  if (!stillAvailable) {
    model.selectedSignalResourceId = numericResources[0]?.id ?? null;
    model.historyItems = [];
    model.historyKey = null;
  }
}

function controlFormKey(form) {
  return [
    model.selectedComponentId ?? "none",
    form.dataset.form ?? "form",
    form.dataset.resourceId ?? "default",
  ].join(":");
}

function captureControlUiState() {
  model.openControlDrawers = Array.from(
    elements.componentDetail.querySelectorAll("[data-control-drawer][open]"),
    (drawer) => drawer.dataset.controlDrawer,
  );
  const drafts = {};
  for (const form of elements.componentDetail.querySelectorAll("form[data-form]")) {
    const values = {};
    for (const control of form.elements) {
      if (!control.name || control.type === "submit" || control.type === "button") continue;
      values[control.name] = control.value;
    }
    drafts[controlFormKey(form)] = values;
  }
  model.controlDrafts = drafts;
}

function restoreControlDrafts() {
  for (const form of elements.componentDetail.querySelectorAll("form[data-form]")) {
    const values = model.controlDrafts[controlFormKey(form)];
    if (!values) continue;
    for (const control of form.elements) {
      if (control.name && Object.hasOwn(values, control.name)) {
        control.value = values[control.name];
      }
    }
  }
}

function applySnapshot(snapshot, options = {}) {
  if (options.preserveControls) captureControlUiState();
  else {
    model.openControlDrawers = [];
    model.controlDrafts = {};
  }
  model.snapshot = snapshot;
  const selectedExists = snapshot.entities.some(
    (entity) => entity.id === model.selectedComponentId,
  );
  if (!selectedExists) {
    model.selectedComponentId = snapshot.entities[0]?.id ?? null;
    model.selectedSignalResourceId = null;
    model.historyItems = [];
    model.historyKey = null;
    model.openControlDrawers = [];
    model.controlDrafts = {};
  }
  ensureSignalSelection();
  model.connected = true;
  elements.refreshButton.disabled = false;
  elements.resetButton.disabled = false;
  elements.disconnectButton.disabled = false;
  elements.workbenchButton.disabled = !model.workbench.available;
  render();
  scheduleExecutionPoll();
}

async function refresh(options = {}) {
  const requestGeneration =
    options.subscriptionGeneration ?? model.subscriptionGeneration;
  const result = await apiRequest("GET", "/simulator/api/state", {
    record: options.record !== false,
  });
  if (requestGeneration !== model.subscriptionGeneration) {
    return false;
  }
  applySnapshot(result.body, { preserveControls: options.preserveControls === true });
  setConnectionStatus("connected", model.subscription ? "Connected · live feed active" : "Connected");
  if (!options.quiet) announce("Simulator state refreshed");
  return true;
}

function clearTimers() {
  if (model.executionPollTimer !== null) {
    window.clearTimeout(model.executionPollTimer);
    model.executionPollTimer = null;
  }
  if (model.eventPollTimer !== null) {
    window.clearTimeout(model.eventPollTimer);
    model.eventPollTimer = null;
  }
  model.eventPollAbortController?.abort();
}

function handleError(error) {
  const message = error instanceof ApiError ? `${error.code}: ${error.message}` : error.message;
  if (error instanceof ApiError && error.status === 401) {
    model.connected = false;
    clearTimers();
    void stopSubscription({ requestDelete: false });
    elements.refreshButton.disabled = true;
    elements.resetButton.disabled = true;
    elements.disconnectButton.disabled = true;
    elements.workbenchButton.disabled = true;
    renderWorkbench();
    setSubscriptionStatus("Off", "idle");
    setConnectionStatus("error", "Authentication failed");
  } else {
    setConnectionStatus("error", message);
  }
  announce(message);
}

async function withBusy(element, task) {
  const previousDisabled = element.disabled;
  element.disabled = true;
  element.setAttribute("aria-busy", "true");
  try {
    await task();
  } catch (error) {
    handleError(error);
  } finally {
    if (
      element === elements.disconnectButton ||
      element === elements.refreshButton ||
      element === elements.resetButton
    ) {
      element.disabled = !model.connected;
    } else {
      element.disabled = previousDisabled;
    }
    element.removeAttribute("aria-busy");
  }
}

function render() {
  renderSummary();
  renderComponents();
  renderDetail();
  renderComponentOverview();
  drawSignalChart();
}

function renderSummary() {
  const snapshot = model.snapshot;
  elements.scenarioName.textContent = snapshot?.scenarioName ?? "—";
  elements.revision.textContent = snapshot ? String(snapshot.revision) : "—";
  elements.simulatorTime.textContent = snapshot ? formatTime(snapshot.currentTime) : "—";
  elements.componentCount.textContent = snapshot ? String(snapshot.entities.length) : "0";
}

function behaviorBadge(behavior) {
  const label = behavior === "online" ? "Online" : behavior === "offline" ? "Offline" : "Timeout";
  return `<span class="status-badge status-${behavior}">${label}</span>`;
}

function qualityBadge(quality = "uncertain") {
  const normalized = ["good", "uncertain", "bad"].includes(quality) ? quality : "uncertain";
  return `<span class="quality-badge quality-${normalized}" data-live-quality>${escapeHtml(normalized)}</span>`;
}

function renderComponents() {
  if (!model.snapshot) {
    elements.componentList.innerHTML =
      '<p class="empty-copy">Connect to load the simulated vehicle.</p>';
    return;
  }

  elements.componentList.innerHTML = model.snapshot.entities
    .map(
      (entity) => `
        <button
          class="component-button"
          type="button"
          data-component-id="${escapeHtml(entity.id)}"
          aria-current="${entity.id === model.selectedComponentId}"
        >
          <span class="component-name">${escapeHtml(entity.name)}</span>
          <span class="component-meta">${escapeHtml(entity.id)}</span>
          <span class="component-stats">
            <span>${escapeHtml(entity.behavior)}</span>
            <span>${entity.faults.length} faults</span>
            <span>${entity.data.length} data</span>
          </span>
        </button>
      `,
    )
    .join("");
}

function drawerOpen(id) {
  return model.openControlDrawers.includes(id) ? " open" : "";
}

function renderDetail() {
  const snapshot = model.snapshot;
  const entity = selectedEntity();
  if (!entity) {
    elements.componentDetail.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">◇</div>
        <h2 id="detail-heading">No component selected</h2>
        <p>Select a component to control its simulated diagnostic state.</p>
      </div>
    `;
    return;
  }

  const executions = snapshot.executions.filter(
    (execution) => execution.entityId === entity.id,
  );
  elements.componentDetail.innerHTML = `
    <div class="detail-title">
      <div>
        <h2 id="detail-heading" tabindex="-1">${escapeHtml(entity.name)}</h2>
        <p class="detail-id">${escapeHtml(entity.id)}</p>
      </div>
      ${behaviorBadge(entity.behavior)}
    </div>

    ${renderSignalMonitor(entity)}

    <div class="control-drawers" aria-label="Experiment controls">
      <details class="control-drawer" data-control-drawer="behavior"${drawerOpen("behavior")}>
        <summary>
          <span>
            <span class="drawer-title">Backend behavior</span>
            <span class="drawer-copy">Offline and timeout simulation</span>
          </span>
          ${behaviorBadge(entity.behavior)}
        </summary>
        <div class="drawer-body">
          <form class="inline-control" data-form="behavior">
            <div>
              <label for="behavior-select">Behavior</label>
              <select id="behavior-select" name="behavior">
                ${["online", "offline", "timeout"]
                  .map(
                    (behavior) =>
                      `<option value="${behavior}" ${entity.behavior === behavior ? "selected" : ""}>${behavior}</option>`,
                  )
                  .join("")}
              </select>
            </div>
            <button class="button button-primary" type="submit">Apply behavior</button>
          </form>
        </div>
      </details>

      <details class="control-drawer" data-control-drawer="faults"${drawerOpen("faults")}>
        <summary>
          <span>
            <span class="drawer-title">Fault injection</span>
            <span class="drawer-copy">Inject or remove diagnostic faults</span>
          </span>
          <span class="count-badge">${entity.faults.length}</span>
        </summary>
        <div class="drawer-body">
          ${renderFaults(entity)}
          <form class="fault-form" data-form="fault">
            <div class="fault-grid">
              <div class="field">
                <label for="fault-code">Fault code</label>
                <input id="fault-code" name="code" required maxlength="64" placeholder="P0C01" />
              </div>
              <div class="field">
                <label for="fault-severity">Severity</label>
                <select id="fault-severity" name="severity">
                  <option value="info">info</option>
                  <option value="warning" selected>warning</option>
                  <option value="critical">critical</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label for="fault-name">Description</label>
              <input
                id="fault-name"
                name="name"
                required
                maxlength="200"
                placeholder="Injected diagnostic fault"
              />
            </div>
            <div class="form-actions">
              <button class="button button-primary" type="submit">Inject fault</button>
            </div>
          </form>
        </div>
      </details>

      <details class="control-drawer" data-control-drawer="data"${drawerOpen("data")}>
        <summary>
          <span>
            <span class="drawer-title">Signal overrides</span>
            <span class="drawer-copy">Force diagnostic and sensor values</span>
          </span>
          <span class="count-badge">${entity.data.length}</span>
        </summary>
        <div class="drawer-body">${renderData(entity)}</div>
      </details>

      <details class="control-drawer" data-control-drawer="operations"${drawerOpen("operations")}>
        <summary>
          <span>
            <span class="drawer-title">Diagnostic operations</span>
            <span class="drawer-copy">Start and observe executions</span>
          </span>
          <span class="count-badge">${entity.operations.length}</span>
        </summary>
        <div class="drawer-body">
          ${renderOperations(entity)}
          ${renderExecutions(executions)}
        </div>
      </details>
    </div>
  `;
  restoreControlDrafts();
}

function renderSignalMonitor(entity) {
  const numericResources = entity.data.filter((resource) => typeof resource.value === "number");
  if (numericResources.length === 0) return "";
  return `
    <section class="signal-monitor" aria-labelledby="signal-monitor-heading">
      <div class="signal-monitor-heading">
        <div>
          <p class="panel-kicker">Live measurement</p>
          <h3 id="signal-monitor-heading">Signal history</h3>
        </div>
        <label class="signal-picker" for="signal-resource-select">
          <span>Signal</span>
          <select id="signal-resource-select" data-action="select-signal">
            ${numericResources
              .map(
                (resource) =>
                  `<option value="${escapeHtml(resource.id)}" ${resource.id === model.selectedSignalResourceId ? "selected" : ""}>${escapeHtml(resource.name)}</option>`,
              )
              .join("")}
          </select>
        </label>
      </div>
      <div id="signal-chart" class="signal-chart" aria-live="off"></div>
      <p id="signal-chart-summary" class="signal-chart-summary">Loading signal history…</p>
    </section>
  `;
}

function renderFaults(entity) {
  if (entity.faults.length === 0) {
    return '<p class="empty-copy">No faults are currently stored.</p>';
  }
  return `
    <ul class="fault-list">
      ${entity.faults
        .map(
          (fault) => `
            <li class="fault-card severity-${escapeHtml(fault.severity)}">
              <div class="resource-heading">
                <div>
                  <span class="fault-code">${escapeHtml(fault.code)}</span>
                  <div class="fault-name">${escapeHtml(fault.name)}</div>
                  <span class="resource-meta">${escapeHtml(fault.status)} · ${escapeHtml(fault.severity)} · ${escapeHtml(fault.id)}</span>
                </div>
                <button
                  class="button button-small"
                  type="button"
                  data-action="remove-fault"
                  data-fault-id="${escapeHtml(fault.id)}"
                  aria-label="Remove fault ${escapeHtml(fault.code)}"
                >Remove</button>
              </div>
            </li>
          `,
        )
        .join("")}
    </ul>
  `;
}

function renderData(entity) {
  if (entity.data.length === 0) {
    return '<p class="empty-copy">This component has no data resources.</p>';
  }
  return `
    <ul class="resource-list">
      ${entity.data
        .map((resource) => {
          const kind = valueKind(resource.value);
          const input = renderValueInput(resource, kind);
          return `
            <li class="resource-card" data-resource-card="${escapeHtml(resource.id)}">
              <div class="resource-heading">
                <div>
                  <div class="resource-name">${escapeHtml(resource.name)}</div>
                  <span class="resource-meta">${escapeHtml(resource.id)}${resource.unit ? ` · ${escapeHtml(resource.unit)}` : ""}</span>
                </div>
                <span class="type-badge">${resource.writable ? "diagnostic writable" : "sensor override"}</span>
              </div>
              <div class="live-reading">
                <output class="live-value" data-live-value>${escapeHtml(formatDisplayValue(resource.value))}</output>
                ${resource.unit ? `<span class="live-unit">${escapeHtml(resource.unit)}</span>` : ""}
                ${qualityBadge(resource.quality)}
              </div>
              <dl class="sample-metadata">
                <div><dt>Timestamp</dt><dd data-live-timestamp>${escapeHtml(formatTime(resource.timestamp))}</dd></div>
                <div><dt>Sequence</dt><dd data-live-sequence>${escapeHtml(resource.sequence ?? "—")}</dd></div>
              </dl>
              <form data-form="data" data-resource-id="${escapeHtml(resource.id)}" data-value-kind="${kind}">
                <div class="field">
                  <label for="data-${escapeHtml(resource.id)}">Experiment override</label>
                  ${input}
                </div>
                <div class="form-actions">
                  <button class="button button-small" type="submit">Apply override</button>
                </div>
              </form>
            </li>
          `;
        })
        .join("")}
    </ul>
  `;
}

function renderComponentOverview() {
  const entity = selectedEntity();
  if (!entity) {
    elements.componentOverview.innerHTML =
      '<p class="empty-copy">Select a component to inspect all live signals and faults.</p>';
    return;
  }

  const activeFaults = entity.faults.filter((fault) => fault.status === "active");
  elements.componentOverview.innerHTML = `
    <div class="overview-identity">
      <strong>${escapeHtml(entity.name)}</strong>
      <span>${escapeHtml(entity.id)}</span>
    </div>
    <section class="overview-faults" aria-labelledby="active-faults-heading">
      <div class="overview-section-heading">
        <h3 id="active-faults-heading">Active faults</h3>
        <span class="count-badge">${activeFaults.length}</span>
      </div>
      ${
        activeFaults.length === 0
          ? '<p class="fault-clear-state"><span aria-hidden="true">✓</span> No active faults</p>'
          : `<ul class="fault-chip-list">${activeFaults
              .map(
                (fault) => `
                  <li class="fault-chip severity-${escapeHtml(fault.severity)}">
                    <span class="fault-code">${escapeHtml(fault.code)}</span>
                    <span class="fault-chip-name">${escapeHtml(fault.name)}</span>
                  </li>
                `,
              )
              .join("")}</ul>`
      }
    </section>
    <section class="overview-signals" aria-labelledby="all-signals-heading">
      <div class="overview-section-heading">
        <h3 id="all-signals-heading">All signals</h3>
        <span class="count-badge">${entity.data.length}</span>
      </div>
      ${
        entity.data.length === 0
          ? '<p class="empty-copy">This component has no data resources.</p>'
          : `<ul class="signal-overview-list">${entity.data
              .map(
                (resource) => `
                  <li class="signal-overview-row" data-resource-card="${escapeHtml(resource.id)}">
                    <div class="signal-overview-name">
                      <strong>${escapeHtml(resource.name)}</strong>
                      <span>${escapeHtml(resource.id)}</span>
                    </div>
                    <div class="signal-overview-reading">
                      <output data-live-value title="${escapeHtml(formatDisplayValue(resource.value))}">${escapeHtml(formatDisplayValue(resource.value))}</output>
                      ${resource.unit ? `<span class="live-unit">${escapeHtml(resource.unit)}</span>` : ""}
                    </div>
                    <div class="signal-overview-meta">
                      ${qualityBadge(resource.quality)}
                      <span>seq <span data-live-sequence>${escapeHtml(resource.sequence ?? "—")}</span></span>
                      <time data-live-timestamp datetime="${escapeHtml(resource.timestamp ?? "")}">${escapeHtml(formatTime(resource.timestamp))}</time>
                    </div>
                  </li>
                `,
              )
              .join("")}</ul>`
      }
    </section>
  `;
}

function renderValueInput(resource, kind) {
  const id = `data-${escapeHtml(resource.id)}`;
  if (kind === "boolean") {
    return `
      <select id="${id}" name="value">
        <option value="true" ${resource.value === true ? "selected" : ""}>true</option>
        <option value="false" ${resource.value === false ? "selected" : ""}>false</option>
      </select>
    `;
  }
  if (kind === "object" || kind === "array") {
    return `<textarea id="${id}" name="value" spellcheck="false">${escapeHtml(formatValue(resource.value))}</textarea>`;
  }
  return `
    <input
      id="${id}"
      name="value"
      type="${kind === "number" ? "number" : "text"}"
      ${kind === "number" ? 'step="any"' : ""}
      value="${escapeHtml(formatValue(resource.value))}"
      required
    />
  `;
}

function renderOperations(entity) {
  if (entity.operations.length === 0) {
    return '<p class="empty-copy">This component has no operations.</p>';
  }
  return `
    <ul class="operation-list">
      ${entity.operations
        .map(
          (operation) => `
            <li class="operation-card">
              <div class="resource-heading">
                <div>
                  <div class="operation-name">${escapeHtml(operation.name)}</div>
                  <span class="operation-meta">${escapeHtml(operation.id)} · ${operation.durationMs}ms</span>
                </div>
                <button
                  class="button button-primary button-small"
                  type="button"
                  data-action="start-operation"
                  data-operation-id="${escapeHtml(operation.id)}"
                >Start</button>
              </div>
            </li>
          `,
        )
        .join("")}
    </ul>
  `;
}

function renderExecutions(executions) {
  if (executions.length === 0) return "";
  return `
    <div class="section-heading execution-heading">
      <div>
        <h3>Executions</h3>
        <p>Live state from the simulator backend.</p>
      </div>
    </div>
    <ul class="execution-list">
      ${executions
        .map(
          (execution) => `
            <li class="execution-card">
              <div class="resource-heading">
                <div>
                  <div class="operation-name">${escapeHtml(execution.operationId)}</div>
                  <span class="operation-meta">${escapeHtml(execution.id)} · ${escapeHtml(execution.startedAt)}</span>
                </div>
                <span class="status-badge status-${execution.state === "failed" ? "offline" : execution.state === "running" ? "timeout" : "online"}">${escapeHtml(execution.state)}</span>
              </div>
            </li>
          `,
        )
        .join("")}
    </ul>
  `;
}

function drawSignalChart() {
  const host = document.querySelector("#signal-chart");
  const summary = document.querySelector("#signal-chart-summary");
  if (!host || !summary) return;

  const entity = selectedEntity();
  const resource = entity?.data.find(
    (candidate) => candidate.id === model.selectedSignalResourceId,
  );
  const samples = model.historyItems.filter(
    (sample) => typeof sample.value === "number" && Number.isFinite(sample.value),
  );

  if (!resource || samples.length === 0) {
    host.innerHTML = '<div class="chart-empty">Waiting for numeric samples…</div>';
    summary.textContent = resource
      ? `Waiting for ${resource.name} samples.`
      : "No numeric signal is available for this component.";
    return;
  }

  const width = 720;
  const height = 220;
  const left = 58;
  const right = 18;
  const top = 18;
  const bottom = 34;
  const values = samples.map((sample) => Number(sample.value));
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = Math.max(rawMax - rawMin, Math.abs(rawMax) * 0.02, 0.1);
  const min = rawMin - span * 0.12;
  const max = rawMax + span * 0.12;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const xAt = (index) => left + (samples.length === 1 ? plotWidth : (index / (samples.length - 1)) * plotWidth);
  const yAt = (value) => top + ((max - value) / (max - min)) * plotHeight;
  const points = samples
    .map((sample, index) => `${xAt(index).toFixed(2)},${yAt(Number(sample.value)).toFixed(2)}`)
    .join(" ");
  const latest = samples.at(-1);
  const first = samples[0];
  const quality = ["good", "uncertain", "bad"].includes(latest.quality)
    ? latest.quality
    : "uncertain";

  host.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="chart-title chart-description">
      <title id="chart-title">${escapeHtml(resource.name)} recent samples</title>
      <desc id="chart-description">${samples.length} samples from ${escapeHtml(formatTime(first.timestamp))} to ${escapeHtml(formatTime(latest.timestamp))}. Latest value ${escapeHtml(formatDisplayValue(latest.value))}${resource.unit ? ` ${escapeHtml(resource.unit)}` : ""}, quality ${escapeHtml(quality)}.</desc>
      <g class="chart-grid" aria-hidden="true">
        <line x1="${left}" y1="${top}" x2="${left}" y2="${height - bottom}" />
        <line x1="${left}" y1="${height - bottom}" x2="${width - right}" y2="${height - bottom}" />
        <line x1="${left}" y1="${top}" x2="${width - right}" y2="${top}" />
        <line x1="${left}" y1="${top + plotHeight / 2}" x2="${width - right}" y2="${top + plotHeight / 2}" />
      </g>
      <g class="chart-labels" aria-hidden="true">
        <text x="${left - 8}" y="${top + 5}" text-anchor="end">${escapeHtml(formatDisplayValue(rawMax))}</text>
        <text x="${left - 8}" y="${height - bottom + 5}" text-anchor="end">${escapeHtml(formatDisplayValue(rawMin))}</text>
        <text x="${left}" y="${height - 8}">${escapeHtml(formatTime(first.timestamp))}</text>
        <text x="${width - right}" y="${height - 8}" text-anchor="end">${escapeHtml(formatTime(latest.timestamp))}</text>
      </g>
      <polyline class="chart-line" points="${points}" fill="none" />
      <circle class="chart-latest quality-${quality}" cx="${xAt(samples.length - 1)}" cy="${yAt(Number(latest.value))}" r="5" />
    </svg>
  `;
  summary.textContent = `${resource.name}: ${formatDisplayValue(latest.value)}${resource.unit ? ` ${resource.unit}` : ""}; ${quality} quality; sample ${latest.sequence}; ${samples.length} samples shown.`;
}

function updateLiveResourceDom(resource) {
  for (const card of document.querySelectorAll("[data-resource-card]")) {
    if (card.dataset.resourceCard !== resource.id) continue;
    const value = card.querySelector("[data-live-value]");
    const timestamp = card.querySelector("[data-live-timestamp]");
    const sequence = card.querySelector("[data-live-sequence]");
    const quality = card.querySelector("[data-live-quality]");
    if (value) value.textContent = formatDisplayValue(resource.value);
    if (timestamp) {
      timestamp.textContent = formatTime(resource.timestamp);
      if (timestamp.tagName === "TIME") timestamp.dateTime = resource.timestamp ?? "";
    }
    if (sequence) sequence.textContent = String(resource.sequence ?? "—");
    if (quality) {
      quality.textContent = resource.quality ?? "uncertain";
      quality.className = `quality-badge quality-${resource.quality ?? "uncertain"}`;
      quality.dataset.liveQuality = "";
    }
  }
}

function parseControlValue(rawValue, kind) {
  if (kind === "number") {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) throw new Error("Enter a valid number");
    return value;
  }
  if (kind === "boolean") return rawValue === "true";
  if (kind === "null") return null;
  if (kind === "object" || kind === "array") {
    const value = JSON.parse(rawValue);
    if (valueKind(value) !== kind) throw new Error(`Enter a JSON ${kind}`);
    return value;
  }
  return rawValue;
}

function scheduleExecutionPoll() {
  if (model.executionPollTimer !== null) {
    window.clearTimeout(model.executionPollTimer);
    model.executionPollTimer = null;
  }
  if (!model.snapshot?.executions.some((execution) => execution.state === "running")) {
    return;
  }
  model.executionPollTimer = window.setTimeout(async () => {
    model.executionPollTimer = null;
    try {
      await refresh({ quiet: true, record: false, preserveControls: true });
    } catch (error) {
      handleError(error);
    }
  }, 750);
}

function appendHistorySample(sample) {
  if (!sample || typeof sample.value !== "number" || !Number.isFinite(sample.value)) return;
  const existing = model.historyItems.findIndex((candidate) => candidate.sequence === sample.sequence);
  if (existing >= 0) model.historyItems[existing] = sample;
  else model.historyItems.push(sample);
  model.historyItems.sort((a, b) => a.sequence - b.sequence);
  model.historyItems = model.historyItems.slice(-120);
}

async function loadSelectedHistory(options = {}) {
  const componentId = model.selectedComponentId;
  const resourceId = model.selectedSignalResourceId;
  if (!model.connected || !componentId || !resourceId) {
    model.historyItems = [];
    model.historyKey = null;
    drawSignalChart();
    return;
  }
  const requestKey = `${componentId}/${resourceId}`;
  const result = await apiRequest(
    "GET",
    `/simulator/api/components/${encodeURIComponent(componentId)}/data/${encodeURIComponent(resourceId)}/history?limit=120`,
    { record: options.record === true },
  );
  if (
    (options.subscriptionGeneration !== undefined &&
      options.subscriptionGeneration !== model.subscriptionGeneration) ||
    model.selectedComponentId !== componentId ||
    model.selectedSignalResourceId !== resourceId
  ) {
    return;
  }
  model.historyKey = requestKey;
  model.historyItems = Array.isArray(result.body?.items) ? result.body.items.slice(-120) : [];
  drawSignalChart();
}

function applyDataSampleEvent(event) {
  if (!event.sample || !event.resourceId) return false;
  const entity = model.snapshot?.entities.find(
    (candidate) => candidate.id === event.componentId,
  );
  const resource = entity?.data.find((candidate) => candidate.id === event.resourceId);
  if (!resource) return false;
  resource.value = event.sample.value;
  resource.timestamp = event.sample.timestamp;
  resource.quality = event.sample.quality;
  resource.sequence = event.sample.sequence;
  model.snapshot.currentTime = event.sample.timestamp;
  if (event.componentId === model.selectedComponentId) updateLiveResourceDom(resource);
  if (
    event.componentId === model.selectedComponentId &&
    event.resourceId === model.selectedSignalResourceId
  ) {
    appendHistorySample(event.sample);
    drawSignalChart();
  }
  renderSummary();
  return true;
}

async function processSubscriptionBatch(batch, generation) {
  if (generation !== model.subscriptionGeneration) return;
  if (model.snapshot) {
    if (typeof batch?.revision === "number") model.snapshot.revision = batch.revision;
    if (typeof batch?.currentTime === "string") model.snapshot.currentTime = batch.currentTime;
    renderSummary();
  }
  const events = Array.isArray(batch?.events) ? batch.events : [];
  let needsRefresh = false;
  for (const event of events) {
    if (event.type === "data.sample") {
      if (!applyDataSampleEvent(event)) needsRefresh = true;
      continue;
    }
    if (event.type === "fault.activated" || event.type === "fault.cleared") {
      needsRefresh = true;
      const detail = event.fault?.code ?? event.componentId;
      recordActivity("EVENT", event.type, 200, 0, detail);
      announce(`${event.type === "fault.activated" ? "Fault activated" : "Fault cleared"}: ${detail}`);
    }
  }
  if (needsRefresh && generation === model.subscriptionGeneration) {
    const applied = await refresh({
      quiet: true,
      record: false,
      subscriptionGeneration: generation,
      preserveControls: true,
    });
    if (applied && generation === model.subscriptionGeneration) {
      await loadSelectedHistory({
        record: false,
        subscriptionGeneration: generation,
      });
    }
  }
}

function isCurrentSubscription(subscription, generation) {
  return (
    model.connected &&
    generation === model.subscriptionGeneration &&
    model.subscription?.id === subscription.id
  );
}

function scheduleEventPoll(delay = 500, generation = model.subscriptionGeneration) {
  if (
    generation !== model.subscriptionGeneration ||
    !model.connected ||
    !model.subscription ||
    model.eventPollGeneration === generation
  ) {
    return;
  }
  if (model.eventPollTimer !== null) window.clearTimeout(model.eventPollTimer);
  const timer = window.setTimeout(() => {
    if (model.eventPollTimer === timer) model.eventPollTimer = null;
    if (generation === model.subscriptionGeneration) {
      void pollSubscription(generation);
    }
  }, delay);
  model.eventPollTimer = timer;
}

async function pollSubscription(expectedGeneration = model.subscriptionGeneration) {
  const subscription = model.subscription;
  if (
    !subscription ||
    !isCurrentSubscription(subscription, expectedGeneration) ||
    model.eventPollGeneration === expectedGeneration
  ) {
    return;
  }

  model.eventPollGeneration = expectedGeneration;
  const controller = new AbortController();
  model.eventPollAbortController = controller;
  let nextPollDelay = 500;

  try {
    const result = await apiRequest(
      "GET",
      `/simulator/api/subscriptions/${encodeURIComponent(subscription.id)}/events?afterSequence=${encodeURIComponent(subscription.cursor)}&limit=100`,
      { record: false, signal: controller.signal },
    );
    if (!isCurrentSubscription(subscription, expectedGeneration)) return;
    model.subscription.cursor = result.body?.cursor ?? model.subscription.cursor;
    setSubscriptionStatus(`Live · #${model.subscription.cursor}`, "live");
    await processSubscriptionBatch(result.body, expectedGeneration);
  } catch (error) {
    if (error?.name === "AbortError") return;
    if (!isCurrentSubscription(subscription, expectedGeneration)) return;
    if (error instanceof ApiError && error.status === 401) {
      handleError(error);
      return;
    }
    if (error instanceof ApiError && error.status === 404) {
      setSubscriptionStatus("Reconnecting…", "idle");
      try {
        await startSubscription();
      } catch (reconnectError) {
        if (model.connected && !model.subscription) {
          announce(reconnectError.message);
        }
      }
      return;
    }
    setSubscriptionStatus("Degraded", "error");
    nextPollDelay = 1500;
  } finally {
    if (model.eventPollGeneration === expectedGeneration) {
      model.eventPollGeneration = null;
    }
    if (model.eventPollAbortController === controller) {
      model.eventPollAbortController = null;
    }
    if (
      isCurrentSubscription(subscription, expectedGeneration) &&
      model.eventPollTimer === null
    ) {
      scheduleEventPoll(nextPollDelay, expectedGeneration);
    }
  }
}

async function deleteSubscription(subscription, options = {}) {
  try {
    await apiRequest(
      "DELETE",
      `/simulator/api/subscriptions/${encodeURIComponent(subscription.id)}`,
      { record: options.record === true },
    );
  } catch (error) {
    if (options.strict === true) throw error;
  }
}

async function startSubscription() {
  const generation = await stopSubscription({ requestDelete: true, record: false });
  if (generation !== model.subscriptionGeneration || !model.connected) return false;

  let result;
  try {
    result = await apiRequest("POST", "/simulator/api/subscriptions", {
      body: {},
      record: true,
    });
  } catch (error) {
    if (generation === model.subscriptionGeneration && model.connected) {
      setSubscriptionStatus("Degraded", "error");
    }
    throw error;
  }
  const subscription = {
    ...result.body,
    cursor: result.body?.cursor ?? 0,
  };
  if (generation !== model.subscriptionGeneration || !model.connected) {
    await deleteSubscription(subscription, { record: false });
    return false;
  }
  model.subscription = subscription;
  setSubscriptionStatus(`Live · #${subscription.cursor}`, "live");
  setConnectionStatus("connected", "Connected · live feed active");
  scheduleEventPoll(0, generation);
  return true;
}

async function stopSubscription(options = {}) {
  const subscription = model.subscription;
  const generation = model.subscriptionGeneration + 1;
  model.subscriptionGeneration = generation;
  if (model.eventPollTimer !== null) {
    window.clearTimeout(model.eventPollTimer);
    model.eventPollTimer = null;
  }
  const controller = model.eventPollAbortController;
  model.eventPollAbortController = null;
  controller?.abort();
  model.subscription = null;
  setSubscriptionStatus("Off", "idle");
  if (subscription && options.requestDelete !== false) {
    await deleteSubscription(subscription, options);
  }
  return generation;
}

async function connect(options = {}) {
  const generation = await stopSubscription({ requestDelete: true, record: false });
  if (generation !== model.subscriptionGeneration) return false;
  setConnectionStatus("idle", "Connecting…");
  const applied = await refresh({
    quiet: options.quiet === true,
    subscriptionGeneration: generation,
  });
  if (!applied) return false;
  const started = await startSubscription();
  if (!started) return false;
  await loadSelectedHistory({ record: false });
  return true;
}

async function disconnect() {
  model.connected = false;
  await stopSubscription({ requestDelete: true, record: false });
  clearTimers();
  model.snapshot = null;
  model.selectedComponentId = null;
  model.selectedSignalResourceId = null;
  model.historyItems = [];
  model.historyKey = null;
  model.openControlDrawers = [];
  model.controlDrafts = {};
  sessionStorage.removeItem("sovd-simulator-token");
  elements.refreshButton.disabled = true;
  elements.resetButton.disabled = true;
  elements.disconnectButton.disabled = true;
  elements.workbenchButton.disabled = true;
  renderWorkbench();
  setConnectionStatus("idle", "Disconnected");
  render();
  announce("Disconnected from simulator");
}

elements.connectionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = elements.connectionForm.querySelector("button[type='submit']");
  await withBusy(button, async () => {
    const token = elements.tokenInput.value.trim();
    if (token) sessionStorage.setItem("sovd-simulator-token", token);
    else sessionStorage.removeItem("sovd-simulator-token");
    await connect();
  });
});

elements.disconnectButton.addEventListener("click", async () => {
  if (elements.workbenchDialog.open && !closeWorkbench()) return;
  await withBusy(elements.disconnectButton, disconnect);
});

elements.workbenchButton.addEventListener("click", async () => {
  if (!model.connected || !model.workbench.available) return;
  elements.workbenchDialog.showModal();
  renderWorkbench({ syncEditor: true });
  if (!workbenchDocument()) {
    await runWorkbenchTask(elements.workbenchButton, () =>
      loadWorkbenchDocument(model.workbench.activeKind),
    );
  }
});

elements.workbenchCloseButton.addEventListener("click", closeWorkbench);

elements.workbenchDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeWorkbench();
});

for (const tab of elements.workbenchTabs) {
  tab.addEventListener("click", () => {
    void selectWorkbenchKind(tab.dataset.documentKind);
  });
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const kind = tab.dataset.documentKind === "odx" ? "otx" : "odx";
    const nextTab = elements.workbenchTabs.find(
      (candidate) => candidate.dataset.documentKind === kind,
    );
    nextTab?.focus();
    void selectWorkbenchKind(kind);
  });
}

elements.workbenchEditor.addEventListener("input", () => {
  const document = workbenchDocument();
  if (!document) return;
  document.draftSource = elements.workbenchEditor.value;
  document.draftValidation = null;
  document.validatedSource = null;
  document.message = "Draft changed. Validate it before saving.";
  renderWorkbench();
});

elements.workbenchReloadButton.addEventListener("click", async () => {
  const document = workbenchDocument();
  if (!document) return;
  if (
    workbenchIsDirty(document) &&
    !window.confirm(`Discard the unsaved ${document.kind.toUpperCase()} draft and reload the file?`)
  ) {
    return;
  }
  await runWorkbenchTask(elements.workbenchReloadButton, () =>
    loadWorkbenchDocument(document.kind, { message: `${document.fileName} reloaded from disk.` }),
  );
});

elements.workbenchValidateButton.addEventListener("click", async () => {
  const document = workbenchDocument();
  if (!document) return;
  await runWorkbenchTask(elements.workbenchValidateButton, async () => {
    const result = await apiRequest(
      "POST",
      `/simulator/api/diagnostic-documents/${encodeURIComponent(document.kind)}/validate`,
      { body: { source: document.draftSource } },
    );
    const candidate = normalizeDiagnosticDocument(result.body, document.kind);
    document.draftValidation = candidate.validation;
    document.validatedSource = candidate.validation.valid
      ? document.draftSource
      : null;
    document.version = candidate.version;
    document.outline = candidate.outline;
    document.message = candidate.validation.valid
      ? "Draft passed document and project metadata-subset validation."
      : `Draft failed validation with ${candidate.validation.errors.length} error(s).`;
    announce(
      candidate.validation.valid
        ? `${document.kind.toUpperCase()} draft is valid`
        : `${document.kind.toUpperCase()} draft is invalid`,
    );
  });
});

elements.workbenchSaveButton.addEventListener("click", async () => {
  const document = workbenchDocument();
  if (
    !document ||
    !workbenchIsDirty(document) ||
    !document.draftValidation?.valid ||
    document.validatedSource !== document.draftSource
  ) {
    return;
  }
  await runWorkbenchTask(elements.workbenchSaveButton, async () => {
    const result = await apiRequest(
      "PUT",
      `/simulator/api/diagnostic-documents/${encodeURIComponent(document.kind)}`,
      {
        body: {
          source: document.draftSource,
          expectedSha256: document.sha256,
        },
      },
    );
    const saved = createEditorDocument(result.body, document.kind);
    saved.message = saved.requiresRestart
      ? `${saved.fileName} saved${saved.backupFileName ? `; previous source is in ${saved.backupFileName}` : ""}. Restart the server to import it into the simulator runtime.`
      : `${saved.fileName} saved and applied.`;
    model.workbench.documents[document.kind] = saved;
    renderWorkbench({ syncEditor: true });
    announce(`${document.kind.toUpperCase()} source saved`);
  });
});

elements.refreshButton.addEventListener("click", async () => {
  await withBusy(elements.refreshButton, async () => {
    await refresh({ preserveControls: true });
    await loadSelectedHistory({ record: false });
  });
});

elements.resetButton.addEventListener("click", async () => {
  if (!window.confirm("Reset all simulator state, sample history, and active executions?")) return;
  await withBusy(elements.resetButton, async () => {
    const result = await apiRequest("POST", "/simulator/api/reset");
    model.historyItems = [];
    model.historyKey = null;
    applySnapshot(result.body);
    await startSubscription();
    await loadSelectedHistory({ record: false });
    announce("Simulator reset to the scenario source");
  });
});

elements.clearLogButton.addEventListener("click", () => {
  model.activities = [];
  renderActivity();
  announce("Activity log cleared");
});

elements.componentList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-component-id]");
  if (!button) return;
  model.selectedComponentId = button.dataset.componentId;
  model.selectedSignalResourceId = null;
  model.historyItems = [];
  model.historyKey = null;
  model.openControlDrawers = [];
  model.controlDrafts = {};
  ensureSignalSelection();
  renderComponents();
  renderDetail();
  renderComponentOverview();
  drawSignalChart();
  document.querySelector("#detail-heading")?.focus();
  loadSelectedHistory({ record: false }).catch(handleError);
});

elements.componentDetail.addEventListener("change", (event) => {
  const select = event.target.closest("[data-action='select-signal']");
  if (!select) return;
  model.selectedSignalResourceId = select.value;
  model.historyItems = [];
  model.historyKey = null;
  drawSignalChart();
  loadSelectedHistory({ record: false }).catch(handleError);
});

elements.componentDetail.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const submitButton = form.querySelector("button[type='submit']");
  const entityId = model.selectedComponentId;
  if (!entityId || !submitButton) return;

  await withBusy(submitButton, async () => {
    const formData = new FormData(form);
    let result;
    if (form.dataset.form === "behavior") {
      const behavior = String(formData.get("behavior"));
      result = await apiRequest(
        "PUT",
        `/simulator/api/components/${encodeURIComponent(entityId)}/behavior`,
        { body: { behavior } },
      );
      announce(`Behavior changed to ${behavior}`);
    } else if (form.dataset.form === "fault") {
      result = await apiRequest(
        "POST",
        `/simulator/api/components/${encodeURIComponent(entityId)}/faults`,
        {
          body: {
            code: String(formData.get("code")),
            name: String(formData.get("name")),
            severity: String(formData.get("severity")),
            status: "active",
          },
        },
      );
      announce("Fault injected");
    } else if (form.dataset.form === "data") {
      const resourceId = form.dataset.resourceId;
      const kind = form.dataset.valueKind;
      const value = parseControlValue(String(formData.get("value")), kind);
      result = await apiRequest(
        "PUT",
        `/simulator/api/components/${encodeURIComponent(entityId)}/data/${encodeURIComponent(resourceId)}`,
        { body: { value } },
      );
      announce(`Data resource ${resourceId} overridden`);
    }
    if (result) {
      if (form.dataset.form === "fault") form.reset();
      applySnapshot(result.body, { preserveControls: true });
      await loadSelectedHistory({ record: false });
    }
  });
});

elements.componentDetail.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || button.dataset.action === "select-signal") return;
  const entityId = model.selectedComponentId;
  if (!entityId) return;

  await withBusy(button, async () => {
    if (button.dataset.action === "remove-fault") {
      const faultId = button.dataset.faultId;
      const result = await apiRequest(
        "DELETE",
        `/simulator/api/components/${encodeURIComponent(entityId)}/faults/${encodeURIComponent(faultId)}`,
      );
      applySnapshot(result.body, { preserveControls: true });
      announce("Fault removed");
    } else if (button.dataset.action === "start-operation") {
      const operationId = button.dataset.operationId;
      await apiRequest(
        "POST",
        `/components/${encodeURIComponent(entityId)}/operations/${encodeURIComponent(operationId)}/executions`,
      );
      await refresh({ quiet: true, record: false, preserveControls: true });
      announce(`Operation ${operationId} started`);
    }
  });
});

window.addEventListener("beforeunload", () => {
  if (!model.subscription) return;
  const token = elements.tokenInput.value.trim();
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  void fetch(
    `/simulator/api/subscriptions/${encodeURIComponent(model.subscription.id)}`,
    { method: "DELETE", headers, keepalive: true },
  );
});

const savedToken = sessionStorage.getItem("sovd-simulator-token");
void loadDiagnosticProvenance();
if (savedToken) {
  elements.tokenInput.value = savedToken;
  connect({ quiet: true }).catch(handleError);
}
