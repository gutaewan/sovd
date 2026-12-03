const elements = {
  connectionForm: document.querySelector("#connection-form"),
  tokenInput: document.querySelector("#token-input"),
  connectionStatus: document.querySelector("#connection-status"),
  scenarioName: document.querySelector("#scenario-name"),
  revision: document.querySelector("#scenario-revision"),
  simulatorTime: document.querySelector("#simulator-time"),
  refreshButton: document.querySelector("#refresh-button"),
  resetButton: document.querySelector("#reset-button"),
  componentCount: document.querySelector("#component-count"),
  componentList: document.querySelector("#component-list"),
  componentDetail: document.querySelector("#component-detail"),
  activityLog: document.querySelector("#activity-log"),
  clearLogButton: document.querySelector("#clear-log-button"),
  announcer: document.querySelector("#announcer"),
};

const model = {
  snapshot: null,
  selectedComponentId: null,
  activities: [],
  connected: false,
  pollTimer: null,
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
      '<li class="empty-copy">Requests and experiment changes appear here.</li>';
    return;
  }

  elements.activityLog.innerHTML = model.activities
    .map((item) => {
      const ok = item.status >= 200 && item.status < 400;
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
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }

  let response;
  let body;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    body = text ? JSON.parse(text) : null;
  } catch (error) {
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

function applySnapshot(snapshot) {
  model.snapshot = snapshot;
  const selectedExists = snapshot.entities.some(
    (entity) => entity.id === model.selectedComponentId,
  );
  if (!selectedExists) {
    model.selectedComponentId = snapshot.entities[0]?.id ?? null;
  }
  model.connected = true;
  elements.refreshButton.disabled = false;
  elements.resetButton.disabled = false;
  render();
  scheduleExecutionPoll();
}

async function refresh(options = {}) {
  const result = await apiRequest("GET", "/simulator/api/state", {
    record: options.record !== false,
  });
  applySnapshot(result.body);
  setConnectionStatus("connected", "Connected to simulator");
  if (!options.quiet) {
    announce("Simulator state refreshed");
  }
}

function handleError(error) {
  const message = error instanceof ApiError ? `${error.code}: ${error.message}` : error.message;
  if (error instanceof ApiError && error.status === 401) {
    model.connected = false;
    elements.refreshButton.disabled = true;
    elements.resetButton.disabled = true;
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
    element.disabled = previousDisabled;
    element.removeAttribute("aria-busy");
  }
}

function render() {
  renderSummary();
  renderComponents();
  renderDetail();
}

function renderSummary() {
  const snapshot = model.snapshot;
  elements.scenarioName.textContent = snapshot?.scenarioName ?? "—";
  elements.revision.textContent = snapshot ? String(snapshot.revision) : "—";
  elements.simulatorTime.textContent = snapshot
    ? new Date(snapshot.currentTime).toLocaleTimeString()
    : "—";
  elements.componentCount.textContent = snapshot ? String(snapshot.entities.length) : "0";
}

function behaviorBadge(behavior) {
  const label = behavior === "online" ? "Online" : behavior === "offline" ? "Offline" : "Timeout";
  return `<span class="status-badge status-${behavior}">${label}</span>`;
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

function renderDetail() {
  const snapshot = model.snapshot;
  const entity = snapshot?.entities.find(
    (candidate) => candidate.id === model.selectedComponentId,
  );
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
        <h2 id="detail-heading">${escapeHtml(entity.name)}</h2>
        <p class="detail-id">${escapeHtml(entity.id)}</p>
      </div>
      ${behaviorBadge(entity.behavior)}
    </div>

    <section class="control-section" aria-labelledby="behavior-heading">
      <div class="section-heading">
        <div>
          <h3 id="behavior-heading">Backend behavior</h3>
          <p>Offline blocks diagnostic access. Timeout affects operation starts.</p>
        </div>
      </div>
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
    </section>

    <section class="control-section" aria-labelledby="faults-heading">
      <div class="section-heading">
        <div>
          <h3 id="faults-heading">Fault injection</h3>
          <p>Injected faults are immediately visible through the diagnostic API.</p>
        </div>
        <span class="count-badge">${entity.faults.length}</span>
      </div>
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
    </section>

    <section class="control-section" aria-labelledby="data-heading">
      <div class="section-heading">
        <div>
          <h3 id="data-heading">Data override</h3>
          <p>Force simulator values, including read-only sensor resources.</p>
        </div>
        <span class="count-badge">${entity.data.length}</span>
      </div>
      ${renderData(entity)}
    </section>

    <section class="control-section" aria-labelledby="operations-heading">
      <div class="section-heading">
        <div>
          <h3 id="operations-heading">Diagnostic operations</h3>
          <p>Starts use the existing diagnostic API rather than the control plane.</p>
        </div>
        <span class="count-badge">${entity.operations.length}</span>
      </div>
      ${renderOperations(entity)}
      ${renderExecutions(executions)}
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
            <li class="resource-card">
              <div class="resource-heading">
                <div>
                  <div class="resource-name">${escapeHtml(resource.name)}</div>
                  <span class="resource-meta">${escapeHtml(resource.id)}${resource.unit ? ` · ${escapeHtml(resource.unit)}` : ""}</span>
                </div>
                <span class="type-badge">${resource.writable ? "diagnostic writable" : "sensor override"}</span>
              </div>
              <form data-form="data" data-resource-id="${escapeHtml(resource.id)}" data-value-kind="${kind}">
                <div class="field">
                  <label for="data-${escapeHtml(resource.id)}">Experiment value</label>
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
    <div class="section-heading">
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
  if (model.pollTimer !== null) {
    window.clearTimeout(model.pollTimer);
    model.pollTimer = null;
  }
  if (!model.snapshot?.executions.some((execution) => execution.state === "running")) {
    return;
  }
  model.pollTimer = window.setTimeout(async () => {
    try {
      await refresh({ quiet: true, record: false });
    } catch (error) {
      handleError(error);
    }
  }, 750);
}

elements.connectionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = elements.connectionForm.querySelector("button[type='submit']");
  await withBusy(button, async () => {
    const token = elements.tokenInput.value.trim();
    if (token) sessionStorage.setItem("sovd-simulator-token", token);
    else sessionStorage.removeItem("sovd-simulator-token");
    setConnectionStatus("idle", "Connecting…");
    await refresh();
  });
});

elements.refreshButton.addEventListener("click", async () => {
  await withBusy(elements.refreshButton, () => refresh());
});

elements.resetButton.addEventListener("click", async () => {
  if (!window.confirm("Reset all simulator state and active executions?")) return;
  await withBusy(elements.resetButton, async () => {
    const result = await apiRequest("POST", "/simulator/api/reset");
    applySnapshot(result.body);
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
  renderComponents();
  renderDetail();
  document.querySelector("#detail-heading")?.focus?.();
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
    if (result) applySnapshot(result.body);
  });
});

elements.componentDetail.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const entityId = model.selectedComponentId;
  if (!entityId) return;

  await withBusy(button, async () => {
    if (button.dataset.action === "remove-fault") {
      const faultId = button.dataset.faultId;
      const result = await apiRequest(
        "DELETE",
        `/simulator/api/components/${encodeURIComponent(entityId)}/faults/${encodeURIComponent(faultId)}`,
      );
      applySnapshot(result.body);
      announce("Fault removed");
    } else if (button.dataset.action === "start-operation") {
      const operationId = button.dataset.operationId;
      await apiRequest(
        "POST",
        `/components/${encodeURIComponent(entityId)}/operations/${encodeURIComponent(operationId)}/executions`,
      );
      await refresh({ quiet: true, record: false });
      announce(`Operation ${operationId} started`);
    }
  });
});

const savedToken = sessionStorage.getItem("sovd-simulator-token");
if (savedToken) {
  elements.tokenInput.value = savedToken;
  setConnectionStatus("idle", "Reconnecting…");
  refresh({ quiet: true }).catch(handleError);
}

