(function () {
  const state = { tasks: [], selectedTaskId: null };

  const $ = (id) => document.getElementById(id);
  const taskListEl = $("taskList");
  const detailTitleEl = $("detailTitle");
  const detailMetaEl = $("detailMeta");
  const detailSummaryEl = $("detailSummary");
  const consoleOutputEl = $("consoleOutput");
  const formEl = $("taskForm");
  const settingsFormEl = $("settingsForm");
  const formMessageEl = $("formMessage");
  const settingsMessageEl = $("settingsMessage");
  const stopBtnEl = $("stopBtn");
  const pushBtnEl = $("pushBtn");
  const refreshBtnEl = $("refreshBtn");
  const healthRefreshBtnEl = $("healthRefreshBtn");
  const toggleSettingsBtnEl = $("toggleSettingsBtn");
  const toggleAdvancedBtnEl = $("toggleAdvancedBtn");
  const toggleMailBtnEl = $("toggleMailBtn");
  const advancedFieldsEl = $("advancedFields");
  const healthGridEl = $("healthGrid");
  const healthMetaEl = $("healthMeta");
  const headerElapsedEl = $("headerElapsed");
  const headerTimerTaskEl = $("headerTimerTask");
  const headerAverageEl = $("headerAverage");
  const headerThroughputEl = $("headerThroughput");
  const headerEstimateEl = $("headerEstimate");
  const headerRemainingEl = $("headerRemaining");

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  function formatDuration(totalSeconds) {
    const seconds = Number(totalSeconds || 0);
    if (seconds <= 0) return "-";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}小时${m}分${s}秒`;
    if (m > 0) return `${m}分${s}秒`;
    return `${s}秒`;
  }

  function parseLocalTime(value) {
    if (!value) return null;
    const time = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(time.getTime()) ? null : time;
  }

  async function fetchJson(url, options) {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.error || "Request failed");
    return data;
  }

  function setDefaults() {
    const defaults = window.__DEFAULTS__ || {};
    formEl.elements.name.value = `grok-task-${Date.now()}`;
    formEl.elements.count.value = defaults.run?.count || 50;
    settingsFormEl.elements.proxy.value = defaults.proxy || "";
    settingsFormEl.elements.browser_proxy.value = defaults.browser_proxy || "";
    settingsFormEl.elements.temp_mail_api_base.value = defaults.temp_mail_api_base || "";
    settingsFormEl.elements.temp_mail_admin_password.value = defaults.temp_mail_admin_password || "";
    settingsFormEl.elements.temp_mail_domain.value = defaults.temp_mail_domain || "";
    settingsFormEl.elements.temp_mail_site_password.value = defaults.temp_mail_site_password || "";
    settingsFormEl.elements.api_endpoint.value = defaults.api?.endpoint || "";
    settingsFormEl.elements.api_token.value = defaults.api?.token || "";
    settingsFormEl.elements.api_append.checked = defaults.api?.append !== false;
    if (settingsFormEl.elements.max_concurrent_tasks) {
      settingsFormEl.elements.max_concurrent_tasks.value = defaults.max_concurrent_tasks || 2;
    }
    formEl.elements.api_append.checked = false;
  }

  function statusClass(status) {
    return `status-pill status-${status || "unknown"}`;
  }

  function healthClass(ok) {
    return ok ? "health-pill health-ok" : "health-pill health-bad";
  }

  function timerTask() {
    const selected = state.tasks.find((task) => task.id === state.selectedTaskId);
    if (selected) return selected;
    return state.tasks.find((task) => task.status === "running") || state.tasks[0] || null;
  }

  function updateHeaderTimer() {
    if (!headerElapsedEl) return;
    const task = timerTask();
    if (!task) {
      headerElapsedEl.textContent = "-";
      headerTimerTaskEl.textContent = "等待任务开始";
      headerAverageEl.textContent = "-";
      headerThroughputEl.textContent = "暂无成功样本";
      headerEstimateEl.textContent = "-";
      headerRemainingEl.textContent = "按当前并发估算";
      return;
    }

    const startedAt = parseLocalTime(task.started_at);
    const finishedAt = parseLocalTime(task.finished_at);
    let elapsed = Number(task.elapsed_seconds || 0);
    if (startedAt && ["running", "stopping"].includes(task.status)) {
      elapsed = Math.max(0, Math.floor((Date.now() - startedAt.getTime()) / 1000));
    } else if (startedAt && finishedAt) {
      elapsed = Math.max(0, Math.floor((finishedAt.getTime() - startedAt.getTime()) / 1000));
    }

    const completed = Number(task.completed_count || 0);
    const failed = Number(task.failed_count || 0);
    const target = Math.max(1, Number(task.target_count || 1));
    const concurrency = Math.max(1, Number((window.__DEFAULTS__ || {}).max_concurrent_tasks || 1));
    const avg = completed > 0 && elapsed > 0 ? elapsed / completed : Number(task.average_success_seconds || 0);
    const estimatedTotal = avg > 0 ? Math.ceil((avg * target) / concurrency) : 0;
    const remainingRounds = Math.max(0, target - completed - failed);
    const estimatedRemaining = avg > 0 ? Math.ceil((avg * remainingRounds) / concurrency) : 0;
    const throughput = elapsed > 0 && completed > 0 ? completed * 3600 / elapsed : Number(task.throughput_per_hour || 0);

    headerElapsedEl.textContent = formatDuration(elapsed);
    headerTimerTaskEl.textContent = `#${task.id} ${task.status} · ${completed}/${target} 成功`;
    headerAverageEl.textContent = avg > 0 ? `${avg.toFixed(1)} 秒` : "-";
    headerThroughputEl.textContent = throughput > 0 ? `${throughput.toFixed(1)} 个/小时` : "等待第一个成功账号";
    headerEstimateEl.textContent = estimatedTotal > 0 ? formatDuration(estimatedTotal) : "-";
    headerRemainingEl.textContent = ["running", "queued", "stopping"].includes(task.status)
      ? `预计剩余 ${formatDuration(estimatedRemaining)} · 并发 ${concurrency}`
      : `已结束 · 总耗时 ${formatDuration(elapsed)}`;
  }

  function renderHealth(data) {
    const items = data.items || [];
    healthMetaEl.textContent = `最近检测时间 ${data.checked_at || "-"}`;
    healthGridEl.innerHTML = items.length ? items.map((item) => `
      <div class="health-card">
        <div class="task-row">
          <strong>${escapeHtml(item.label)}</strong>
          <span class="${healthClass(item.ok)}">${item.ok ? "正常" : "异常"}</span>
        </div>
        <div class="health-summary">${escapeHtml(item.summary || "-")}</div>
        <div class="health-target">${escapeHtml(item.target || "-")}</div>
        <div class="health-detail">${escapeHtml(item.detail || "-")}</div>
      </div>
    `).join("") : '<div class="empty">暂无健康检查结果</div>';
  }

  function renderTaskList() {
    if (!state.tasks.length) {
      taskListEl.innerHTML = '<div class="empty">暂无任务</div>';
      updateHeaderTimer();
      return;
    }
    taskListEl.innerHTML = state.tasks.map((task) => `
      <button class="task-card ${task.id === state.selectedTaskId ? "selected" : ""}" data-task-id="${task.id}">
        <div class="task-row">
          <strong title="${escapeHtml(task.name)}">#${task.id} ${escapeHtml(task.name)}</strong>
          <span class="${statusClass(task.status)}">${escapeHtml(task.status)}</span>
        </div>
        <div class="task-subrow">执行次数 ${task.target_count}</div>
        <div class="task-actions">
          <span class="task-action-hint">点击查看日志</span>
          <button class="button button-danger button-small" type="button" data-delete-task-id="${task.id}">删除</button>
        </div>
      </button>
    `).join("");

    taskListEl.querySelectorAll("[data-task-id]").forEach((button) => {
      button.addEventListener("click", () => {
        state.selectedTaskId = Number(button.dataset.taskId);
        renderTaskList();
        refreshDetail();
      });
    });
    taskListEl.querySelectorAll("[data-delete-task-id]").forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.stopPropagation();
        const taskId = Number(button.dataset.deleteTaskId);
        if (!window.confirm(`确认删除任务 #${taskId} 吗？`)) return;
        try {
          await fetchJson(`/api/tasks/${taskId}`, { method: "DELETE" });
          if (state.selectedTaskId === taskId) {
            state.selectedTaskId = null;
            detailTitleEl.textContent = "实时控制台";
            detailSummaryEl.innerHTML = "";
            detailMetaEl.innerHTML = "";
            consoleOutputEl.textContent = "选择任务后显示输出";
          }
          await refreshTasks();
          await refreshDetail();
        } catch (error) {
          formMessageEl.textContent = error.message;
          formMessageEl.className = "form-message error";
        }
      });
    });
    updateHeaderTimer();
  }

  function renderTaskDetail(task) {
    detailTitleEl.textContent = `任务 #${task.id} · ${task.name}`;
    stopBtnEl.disabled = !["queued", "running", "stopping"].includes(task.status);
    pushBtnEl.disabled = Number(task.completed_count || 0) <= 0;
    detailSummaryEl.innerHTML = [
      ["状态", task.status],
      ["目标次数", task.target_count],
      ["成功数", task.completed_count],
      ["失败数", task.failed_count],
      ["当前轮次", task.current_round],
      ["当前阶段", task.current_phase || "-"],
      ["总耗时", formatDuration(task.elapsed_seconds)],
      ["平均/成功账号", task.average_success_seconds ? `${task.average_success_seconds} 秒` : "-"],
      ["成功速度", task.throughput_per_hour ? `${task.throughput_per_hour} 个/小时` : "-"],
    ].map(([label, value]) => `
      <div class="summary-item">
        <div class="meta-item-label">${escapeHtml(label)}</div>
        <div class="meta-item-value">${escapeHtml(value)}</div>
      </div>
    `).join("");

    const cfg = task.config || {};
    detailMetaEl.innerHTML = [
      ["邮箱 API Base", cfg.temp_mail_api_base || "-"],
      ["邮箱域名", cfg.temp_mail_domain || "-"],
      ["邮箱管理密码", cfg.temp_mail_admin_password || "-"],
      ["站点密码", cfg.temp_mail_site_password || "-"],
      ["请求代理", cfg.proxy || "-"],
      ["浏览器代理", cfg.browser_proxy || "-"],
      ["最近邮箱", task.last_email || "-"],
      ["最近错误", task.last_error || "-"],
      ["创建时间", task.created_at || "-"],
      ["开始时间", task.started_at || "-"],
      ["结束时间", task.finished_at || "-"],
      ["PID", task.pid || "-"],
    ].map(([label, value]) => `
      <div class="meta-item">
        <div class="meta-item-label">${escapeHtml(label)}</div>
        <div class="meta-item-value">${escapeHtml(value)}</div>
      </div>
    `).join("");
  }

  async function refreshTasks() {
    const data = await fetchJson("/api/tasks");
    state.tasks = data.tasks || [];
    if (!state.selectedTaskId && state.tasks.length) state.selectedTaskId = state.tasks[0].id;
    renderTaskList();
  }

  async function refreshDetail() {
    if (!state.selectedTaskId) {
      updateHeaderTimer();
      return;
    }
    const taskData = await fetchJson(`/api/tasks/${state.selectedTaskId}`);
    const idx = state.tasks.findIndex((task) => task.id === taskData.task.id);
    if (idx >= 0) state.tasks[idx] = taskData.task;
    renderTaskDetail(taskData.task);
    updateHeaderTimer();
    const logData = await fetchJson(`/api/tasks/${state.selectedTaskId}/logs?limit=250`);
    consoleOutputEl.innerHTML = escapeHtml((logData.lines || []).join("\n"));
    consoleOutputEl.scrollTop = consoleOutputEl.scrollHeight;
  }

  async function refreshAll() {
    try {
      await refreshTasks();
      await refreshDetail();
    } catch (error) {
      formMessageEl.textContent = error.message;
      formMessageEl.className = "form-message error";
    }
  }

  async function refreshHealth() {
    try {
      healthMetaEl.textContent = "检测中...";
      renderHealth(await fetchJson("/api/health"));
    } catch (error) {
      healthMetaEl.textContent = `检测失败: ${error.message}`;
      healthGridEl.innerHTML = '<div class="empty">健康检查失败</div>';
    }
  }

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = {
      name: formEl.elements.name.value.trim(),
      count: Number(formEl.elements.count.value),
      proxy: formEl.elements.proxy.value.trim() || null,
      browser_proxy: formEl.elements.browser_proxy.value.trim() || null,
      temp_mail_api_base: formEl.elements.temp_mail_api_base.value.trim() || null,
      temp_mail_admin_password: formEl.elements.temp_mail_admin_password.value.trim() || null,
      temp_mail_domain: formEl.elements.temp_mail_domain.value.trim() || null,
      temp_mail_site_password: formEl.elements.temp_mail_site_password.value.trim() || null,
      api_endpoint: formEl.elements.api_endpoint.value.trim() || null,
      api_token: formEl.elements.api_token.value.trim() || null,
      api_append: formEl.elements.api_append.checked ? true : null,
    };
    try {
      const data = await fetchJson("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      state.selectedTaskId = data.task.id;
      formMessageEl.textContent = `任务 #${data.task.id} 已创建`;
      formMessageEl.className = "form-message success";
      await refreshAll();
    } catch (error) {
      formMessageEl.textContent = error.message;
      formMessageEl.className = "form-message error";
    }
  });

  stopBtnEl.addEventListener("click", async () => {
    if (!state.selectedTaskId) return;
    try {
      await fetchJson(`/api/tasks/${state.selectedTaskId}/stop`, { method: "POST" });
      await refreshAll();
    } catch (error) {
      formMessageEl.textContent = error.message;
      formMessageEl.className = "form-message error";
    }
  });

  pushBtnEl.addEventListener("click", async () => {
    if (!state.selectedTaskId) return;
    try {
      const data = await fetchJson(`/api/tasks/${state.selectedTaskId}/push`, { method: "POST" });
      formMessageEl.textContent = `已推送 ${data.count || 0} 个已有 Token`;
      formMessageEl.className = "form-message success";
      await refreshAll();
    } catch (error) {
      formMessageEl.textContent = error.message;
      formMessageEl.className = "form-message error";
    }
  });

  settingsFormEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = {
      proxy: settingsFormEl.elements.proxy.value.trim(),
      browser_proxy: settingsFormEl.elements.browser_proxy.value.trim(),
      temp_mail_api_base: settingsFormEl.elements.temp_mail_api_base.value.trim(),
      temp_mail_admin_password: settingsFormEl.elements.temp_mail_admin_password.value.trim(),
      temp_mail_domain: settingsFormEl.elements.temp_mail_domain.value.trim(),
      temp_mail_site_password: settingsFormEl.elements.temp_mail_site_password.value.trim(),
      api_endpoint: settingsFormEl.elements.api_endpoint.value.trim(),
      api_token: settingsFormEl.elements.api_token.value.trim(),
      api_append: settingsFormEl.elements.api_append.checked,
      max_concurrent_tasks: Number(settingsFormEl.elements.max_concurrent_tasks?.value || 2),
    };
    try {
      const data = await fetchJson("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      window.__DEFAULTS__ = data.defaults || window.__DEFAULTS__;
      settingsMessageEl.textContent = "默认配置已保存";
      settingsMessageEl.className = "form-message success";
      setDefaults();
      updateHeaderTimer();
      await refreshHealth();
    } catch (error) {
      settingsMessageEl.textContent = error.message;
      settingsMessageEl.className = "form-message error";
    }
  });

  refreshBtnEl.addEventListener("click", refreshAll);
  healthRefreshBtnEl.addEventListener("click", refreshHealth);
  toggleAdvancedBtnEl.addEventListener("click", () => {
    advancedFieldsEl.classList.toggle("hidden");
    toggleAdvancedBtnEl.textContent = advancedFieldsEl.classList.contains("hidden") ? "高级设置" : "收起高级设置";
  });
  toggleSettingsBtnEl.addEventListener("click", () => {
    settingsFormEl.classList.toggle("hidden");
    toggleSettingsBtnEl.textContent = settingsFormEl.classList.contains("hidden") ? "展开系统默认配置" : "收起系统默认配置";
  });
  toggleMailBtnEl.addEventListener("click", () => {
    detailMetaEl.classList.toggle("hidden");
    toggleMailBtnEl.textContent = detailMetaEl.classList.contains("hidden") ? "展开临时邮箱参数" : "收起临时邮箱参数";
  });

  setDefaults();
  refreshHealth();
  refreshAll();
  window.setInterval(updateHeaderTimer, 1000);
  window.setInterval(refreshAll, 2000);
  window.setInterval(refreshHealth, 15000);
})();
