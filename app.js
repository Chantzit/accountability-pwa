// FILE: app.js
import { loadState, saveState, makeId } from "./storage.js";

const DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const els = {
  taskList: document.getElementById("taskList"),
  taskDetail: document.getElementById("taskDetail"),
  btnNewTask: document.getElementById("btnNewTask"),
  btnViewToday: document.getElementById("btnViewToday"),
  btnViewAll: document.getElementById("btnViewAll"),
  chkShowCompleted: document.getElementById("chkShowCompleted"),
};

let state = migrate(loadState() ?? seed());

let viewMode = state.ui?.viewMode ?? "today";                // "today" | "all"
let showCompleted = state.ui?.showCompleted ?? false;        // show tasks completed for today
let selectedTaskId = state.ui?.selectedTaskId ?? null;
let activeTaskId = state.ui?.activeTaskId ?? null;           // focus mode: lock to this task

// Banner (ephemeral UI only)
let bannerTimer = null;
let bannerVisible = false;
let bannerText = "";
let bannerShowStop = false;
let bannerKind = "normal"; // "normal" | "install"

// Install hint banner (iPhone Safari only)
const INSTALL_DISMISS_KEY = "ap_install_hint_dismissed_at";
const INSTALL_SNOOZE_DAYS = 3;       // TWEAK: show at most every N days (e.g. 1, 3, 7)
const INSTALL_BANNER_MS = 15000;     // TWEAK: hint visibility duration (ms)

ensureToast();

persist();
render();

// iPhone Safari helper: suggest "Add to Home Screen" when not installed
maybeShowInstallBanner();

els.btnViewToday.addEventListener("click", () => {
  viewMode = "today";
  persist();
  render();
});

els.btnViewAll.addEventListener("click", () => {
  viewMode = "all";
  persist();
  render();
});

els.chkShowCompleted.addEventListener("change", () => {
  showCompleted = els.chkShowCompleted.checked;
  persist();
  render();
});

els.btnNewTask.addEventListener("click", () => openNewTaskModal());

// ----------------------
// Seed / Migration
// ----------------------
function seed() {
  const allDays = [true,true,true,true,true,true,true];
  return {
    ui: { viewMode: "today", showCompleted: false, selectedTaskId: null, activeTaskId: null },
    tasks: [
      {
        id: makeId(),
        title: "Stretching",
        description: "Quick daily routine. Check off as you go.",
        schedule: { days: allDays, time: "07:30" },
        steps: [
          { id: makeId(), text: "Neck rolls (30s)" },
          { id: makeId(), text: "Hamstring stretch (30s each side)" },
          { id: makeId(), text: "Hip flexor stretch (30s each side)" },
          { id: makeId(), text: "Shoulder stretch (30s each side)" },
        ],
        progress: {}, // dateKey -> { doneStepIds: [] }
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: makeId(),
        title: "Clean Living Room",
        description: "Reset the space so future-you doesn't pay the price.",
        schedule: { days: allDays, time: "" },
        steps: [
          { id: makeId(), text: "Pick up toys" },
          { id: makeId(), text: "Put dishes in sink" },
          { id: makeId(), text: "Quick vacuum high-traffic areas" },
          { id: makeId(), text: "Wipe coffee table" },
        ],
        progress: {},
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
  };
}

function migrate(s) {
  // Ensure new fields exist; migrate old step.done into today's progress if present
  const today = todayKey();
  s.ui ??= { viewMode: "today", showCompleted: false, selectedTaskId: null, activeTaskId: null };
  s.tasks ??= [];

  for (const t of s.tasks) {
    t.schedule ??= { days: [true,true,true,true,true,true,true], time: "" };
    if (!Array.isArray(t.schedule.days) || t.schedule.days.length !== 7) {
      t.schedule.days = [true,true,true,true,true,true,true];
    }
    t.schedule.time ??= "";
    t.progress ??= {};

    // old format had steps with done: boolean
    if (Array.isArray(t.steps) && t.steps.some(x => typeof x.done === "boolean")) {
      const doneIds = t.steps.filter(x => x.done).map(x => x.id);
      t.progress[today] = { doneStepIds: doneIds };
      // remove old done property
      t.steps = t.steps.map(x => ({ id: x.id, text: x.text }));
      t.updatedAt = Date.now();
    }

    // normalize steps
    t.steps ??= [];
    t.steps = t.steps.map(x => ({ id: x.id ?? makeId(), text: String(x.text ?? "") }));
  }

  // ui defaults
  s.ui.activeTaskId ??= null;

  return s;
}

// ----------------------
// Persistence + Rendering
// ----------------------
function persist() {
  state.ui = { viewMode, showCompleted, selectedTaskId, activeTaskId };
  saveState(state);
}

function render() {
  // If focus mode is active, always keep selection locked to active task
  if (activeTaskId) selectedTaskId = activeTaskId;

  // topbar state
  els.btnViewToday.classList.toggle("active", viewMode === "today");
  els.btnViewAll.classList.toggle("active", viewMode === "all");
  els.chkShowCompleted.checked = showCompleted;

  renderTaskList();
  renderTaskDetail();
  renderToast();
}

function getVisibleTasks() {
  const today = todayKey();
  if (viewMode === "all") return state.tasks;

  // Today view: only tasks scheduled today; optionally hide completed-for-today
  const dow = new Date().getDay();
  return state.tasks.filter(t => {
    if (!t.schedule?.days?.[dow]) return false;
    if (!showCompleted && isCompletedOnDate(t, today)) return false;
    return true;
  });
}

function ensureSelectionVisible(visible) {
  // If current selection is not visible in the current list, pick the first visible.
  if (!selectedTaskId) {
    selectedTaskId = visible[0]?.id ?? null;
    return;
  }
  const stillVisible = visible.some(t => t.id === selectedTaskId);
  if (!stillVisible) selectedTaskId = visible[0]?.id ?? null;
}

function renderTaskList() {
  const visible = getVisibleTasks();
  ensureSelectionVisible(visible);

  els.taskList.innerHTML = "";

  if (visible.length === 0) {
    if (viewMode === "today") {
      els.taskList.innerHTML = `<div class="detail empty">No tasks due today.</div>`;
    } else {
      els.taskList.innerHTML = `<div class="detail empty">No tasks yet. Click "+ Task".</div>`;
    }
    return;
  }

  const today = todayKey();
  const dow = new Date().getDay();

  for (const t of visible) {
    const card = document.createElement("div");
    card.className = "card";
    card.setAttribute("role", "button");
    card.tabIndex = 0;

    const doneCount = countDoneSteps(t, today);
    const total = t.steps.length;
    const completedToday = isCompletedOnDate(t, today);

    let meta = "";
    if (viewMode === "today") {
      meta = `${doneCount}/${total} steps`;
      if (completedToday) meta += " • completed";
    } else {
      meta = summarizeSchedule(t, dow);
      if (completedToday) meta += " • completed today";
    }

    const isSelected = (t.id === selectedTaskId);
    const isActive = (t.id === activeTaskId);

    card.innerHTML = `
      <div class="cardTitle">${escapeHtml(t.title || "Untitled")}</div>
      <div class="cardMeta">${escapeHtml(meta)}${isActive ? " • FOCUS" : ""}</div>
    `;

    if (isSelected) {
      card.style.outline = "2px solid rgba(34,197,94,0.35)";
    }
    if (isActive) {
      card.style.outline = "2px solid rgba(34,197,94,0.60)";
    }
    if (activeTaskId && !isActive) {
      card.style.opacity = "0.55";
    }

    card.addEventListener("click", () => {
      if (activeTaskId && t.id !== activeTaskId) {
        showBanner("Focus mode is on. Finish or Stop to switch.", { showStop: true, durationMs: 2400 });
        return;
      }

      selectedTaskId = t.id;
      persist();
      render();
    });

    els.taskList.appendChild(card);
  }
}

function renderTaskDetail() {
  const effectiveId = activeTaskId ?? selectedTaskId;
  const t = state.tasks.find(x => x.id === effectiveId);
  if (!t) {
    els.taskDetail.className = "detail empty";
    els.taskDetail.textContent = "Select a task on the left.";
    return;
  }

  const today = todayKey();
  const completedToday = isCompletedOnDate(t, today);
  const doneSet = getDoneSet(t, today);
  const nextStep = t.steps.find(s => !doneSet.has(s.id));

  els.taskDetail.className = "detail";

  const focusBtn = (activeTaskId === t.id)
    ? `<button id="btnStopFocus" class="smallBtn danger" title="Exit focus mode">Stop</button>`
    : `<button id="btnStartFocus" class="smallBtn" title="Lock onto this task">Start</button>`;

  els.taskDetail.innerHTML = `
    <div class="row" style="margin-bottom:12px;">
      <div style="font-weight:800;font-size:18px;">Task</div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end;">
        ${focusBtn}
        <button id="btnResetToday" class="smallBtn" title="Clear today's checkmarks">Reset Today</button>
        <button id="btnAddStep" class="smallBtn">+ Step</button>
        <button id="btnDeleteTask" class="smallBtn danger">Delete</button>
      </div>
    </div>

    ${activeTaskId ? `<div class="apFocusPill">FOCUS MODE</div>` : ""}

    ${completedToday ? `<div class="scheduleBar"><span class="badge">Completed today</span></div>` : ""}

    ${(!completedToday && nextStep) ? `<div class="apNext">Next step: <span class="apNextText">${escapeHtml(nextStep.text)}</span></div>` : ""}

    <div class="field" style="margin-top:12px;">
      <div class="label">Title</div>
      <input id="inpTitle" class="input" value="${escapeAttr(t.title)}" />
    </div>

    <div class="field">
      <div class="label">Description</div>
      <textarea id="inpDesc" class="textarea">${escapeHtml(t.description || "")}</textarea>
    </div>

    <div style="font-weight:800;margin-top:8px;">Schedule</div>
    <div class="note">A task shows in <b>Today</b> when its day is checked below.</div>

    <div class="field" style="margin-top:10px;">
      <div class="label">Time (optional)</div>
      <input id="inpTime" class="input" type="time" value="${escapeAttr(t.schedule?.time || "")}" />
    </div>

    <div class="scheduleBar">
      <button id="btnDaysAll" class="smallBtn" type="button">Select All</button>
      <button id="btnDaysWeekdays" class="smallBtn" type="button">Weekdays</button>
      <button id="btnDaysWeekends" class="smallBtn" type="button">Weekends</button>
      <button id="btnDaysNone" class="smallBtn danger" type="button">None</button>
    </div>

    <div id="dowGrid" class="dowGrid"></div>

    <div style="font-weight:800;margin-top:14px;">Checklist (for today)</div>
    <div id="checklist" class="checklist"></div>
  `;

  // wire up fields
  const inpTitle = document.getElementById("inpTitle");
  const inpDesc  = document.getElementById("inpDesc");
  const inpTime  = document.getElementById("inpTime");

  const btnResetToday = document.getElementById("btnResetToday");
  const btnAddStep = document.getElementById("btnAddStep");
  const btnDeleteTask = document.getElementById("btnDeleteTask");

  const btnDaysAll = document.getElementById("btnDaysAll");
  const btnDaysWeekdays = document.getElementById("btnDaysWeekdays");
  const btnDaysWeekends = document.getElementById("btnDaysWeekends");
  const btnDaysNone = document.getElementById("btnDaysNone");

  const dowGrid = document.getElementById("dowGrid");
  const checklist = document.getElementById("checklist");

  const btnStartFocus = document.getElementById("btnStartFocus");
  const btnStopFocus = document.getElementById("btnStopFocus");

  if (btnStartFocus) {
    btnStartFocus.addEventListener("click", () => {
      activeTaskId = t.id;
      selectedTaskId = t.id;
      persist();
      showBanner(`Focus started: ${t.title}`, { showStop: true, durationMs: 2200 });
      render();
    });
  }

  if (btnStopFocus) {
    btnStopFocus.addEventListener("click", () => {
      stopFocus();
    });
  }

  inpTitle.addEventListener("input", () => {
    t.title = inpTitle.value;
    t.updatedAt = Date.now();
    persist();
    renderTaskList();
  });

  inpDesc.addEventListener("input", () => {
    t.description = inpDesc.value;
    t.updatedAt = Date.now();
    persist();
  });

  inpTime.addEventListener("input", () => {
    t.schedule.time = inpTime.value;
    t.updatedAt = Date.now();
    persist();
    renderTaskList();
  });

  btnDeleteTask.addEventListener("click", () => {
    const idx = state.tasks.findIndex(x => x.id === t.id);
    if (idx >= 0) state.tasks.splice(idx, 1);

    if (activeTaskId === t.id) activeTaskId = null;

    selectedTaskId = getVisibleTasks()[0]?.id ?? state.tasks[0]?.id ?? null;
    persist();
    render();
  });

  btnAddStep.addEventListener("click", () => {
    t.steps.push({ id: makeId(), text: "New step" });
    cleanupProgressAfterStepChange(t);
    t.updatedAt = Date.now();
    persist();
    render();
  });

  btnResetToday.addEventListener("click", () => {
    t.progress[today] = { doneStepIds: [] };
    t.updatedAt = Date.now();
    persist();
    render();
  });

  // days of week UI
  renderDaysGrid(t, dowGrid);

  btnDaysAll.addEventListener("click", () => {
    t.schedule.days = [true,true,true,true,true,true,true];
    t.updatedAt = Date.now();
    persist();
    render();
  });
  btnDaysWeekdays.addEventListener("click", () => {
    t.schedule.days = [false,true,true,true,true,true,false];
    t.updatedAt = Date.now();
    persist();
    render();
  });
  btnDaysWeekends.addEventListener("click", () => {
    t.schedule.days = [true,false,false,false,false,false,true];
    t.updatedAt = Date.now();
    persist();
    render();
  });
  btnDaysNone.addEventListener("click", () => {
    t.schedule.days = [false,false,false,false,false,false,false];
    t.updatedAt = Date.now();
    persist();
    render();
  });

  // checklist (for today)
  checklist.innerHTML = "";

  if (t.steps.length === 0) {
    checklist.innerHTML = `<div class="detail empty">No steps yet. Click "+ Step".</div>`;
    return;
  }

  for (const s of t.steps) {
    const row = document.createElement("div");
    row.className = "check";

    const checked = doneSet.has(s.id);

    row.innerHTML = `
      <input type="checkbox" ${checked ? "checked" : ""} />
      <div class="checkText ${checked ? "done" : ""}"></div>
      <button class="smallBtn danger" title="Delete step">x</button>
    `;

    const cb = row.querySelector("input");
    const text = row.querySelector(".checkText");
    const del = row.querySelector("button");

    text.contentEditable = "true";
    text.textContent = s.text;

    cb.addEventListener("change", () => {
      const wasCompleted = isCompletedOnDate(t, today);

      const set = getDoneSet(t, today);
      if (cb.checked) set.add(s.id);
      else set.delete(s.id);

      setDoneSet(t, today, set);
      t.updatedAt = Date.now();
      persist();

      const nowCompleted = isCompletedOnDate(t, today);

      // If this was the final step for the focused task, auto-jump to next (A + banner).
      if (!wasCompleted && nowCompleted) {
        handleJustCompleted(t.id);
        return;
      }

      render();
    });

    text.addEventListener("input", () => {
      s.text = text.textContent ?? "";
      t.updatedAt = Date.now();
      persist();
    });

    del.addEventListener("click", () => {
      t.steps = t.steps.filter(x => x.id !== s.id);

      // Remove this step from all date progress
      for (const k of Object.keys(t.progress ?? {})) {
        const ids = new Set((t.progress[k]?.doneStepIds ?? []).filter(id => id !== s.id));
        t.progress[k] = { doneStepIds: Array.from(ids) };
      }

      t.updatedAt = Date.now();
      persist();
      render();
    });

    checklist.appendChild(row);
  }
}

function renderDaysGrid(t, container) {
  container.innerHTML = "";
  t.schedule.days ??= [true,true,true,true,true,true,true];

  for (let i = 0; i < 7; i++) {
    const chip = document.createElement("label");
    chip.className = "dowChip";
    chip.innerHTML = `
      <input type="checkbox" ${t.schedule.days[i] ? "checked" : ""} />
      <span>${DOW[i]}</span>
    `;

    const cb = chip.querySelector("input");
    cb.addEventListener("change", () => {
      t.schedule.days[i] = cb.checked;
      t.updatedAt = Date.now();
      persist();
      renderTaskList();
    });

    container.appendChild(chip);
  }
}

// ----------------------
// Focus mode completion handling
// ----------------------
function handleJustCompleted(completedTaskId) {
  // If focus mode isn't active for this task, just re-render.
  if (!activeTaskId || activeTaskId !== completedTaskId) {
    showBanner("Nice. Task completed.", { showStop: false, durationMs: 2200 });
    render();
    return;
  }

  // Move to next visible task (auto-jump) and show a banner with a Stop option.
  const next = pickNextVisibleTask();

  if (!next) {
    activeTaskId = null;
    showBanner("Nice. You're done for today.", { showStop: false, durationMs: 2800 });
    persist();
    render();
    return;
  }

  activeTaskId = next.id;
  selectedTaskId = next.id;
  persist();

  showBanner(`Nice. Next up: ${next.title}`, { showStop: true, durationMs: 2800 });
  render();
}

function pickNextVisibleTask() {
  // After completion, the completed task may disappear (Today view hides completed).
  // Pick the first visible task in the current view.
  const visible = getVisibleTasks();
  return visible[0] ?? null;
}

function stopFocus() {
  activeTaskId = null;
  persist();
  showBanner("Focus stopped.", { showStop: false, durationMs: 1800 });
  render();
}

// ----------------------
// New Task Modal
// ----------------------
function openNewTaskModal() {
  const allDays = [true,true,true,true,true,true,true];
  const draft = {
    title: "New Task",
    description: "",
    time: "",
    days: [...allDays],
  };

  const back = document.createElement("div");
  back.className = "modalBack";
  back.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Create Task">
      <div class="modalHead">
        <div style="font-weight:900;">Create Task</div>
        <button id="mClose" class="smallBtn danger" type="button">x</button>
      </div>
      <div class="modalBody">
        <div class="field">
          <div class="label">Title</div>
          <input id="mTitle" class="input" value="${escapeAttr(draft.title)}" />
        </div>

        <div class="field">
          <div class="label">Description</div>
          <textarea id="mDesc" class="textarea">${escapeHtml(draft.description)}</textarea>
        </div>

        <div style="font-weight:800;margin-top:8px;">Schedule</div>
        <div class="note">Check the days this task is required.</div>

        <div class="field" style="margin-top:10px;">
          <div class="label">Time (optional)</div>
          <input id="mTime" class="input" type="time" value="${escapeAttr(draft.time)}" />
        </div>

        <div class="scheduleBar">
          <button id="mAll" class="smallBtn" type="button">Select All</button>
          <button id="mWeekdays" class="smallBtn" type="button">Weekdays</button>
          <button id="mWeekends" class="smallBtn" type="button">Weekends</button>
          <button id="mNone" class="smallBtn danger" type="button">None</button>
        </div>

        <div id="mDow" class="dowGrid"></div>
      </div>

      <div class="modalFoot">
        <button id="mCancel" class="smallBtn" type="button">Cancel</button>
        <button id="mCreate" class="btn" type="button">Create</button>
      </div>
    </div>
  `;

  document.body.appendChild(back);

  const mClose = back.querySelector("#mClose");
  const mCancel = back.querySelector("#mCancel");
  const mCreate = back.querySelector("#mCreate");
  const mTitle = back.querySelector("#mTitle");
  const mDesc = back.querySelector("#mDesc");
  const mTime = back.querySelector("#mTime");
  const mDow = back.querySelector("#mDow");

  function close() { back.remove(); }

  function rerenderDow() {
    mDow.innerHTML = "";
    for (let i = 0; i < 7; i++) {
      const chip = document.createElement("label");
      chip.className = "dowChip";
      chip.innerHTML = `
        <input type="checkbox" ${draft.days[i] ? "checked" : ""} />
        <span>${DOW[i]}</span>
      `;
      const cb = chip.querySelector("input");
      cb.addEventListener("change", () => { draft.days[i] = cb.checked; });
      mDow.appendChild(chip);
    }
  }

  rerenderDow();

  back.querySelector("#mAll").addEventListener("click", () => { draft.days = [true,true,true,true,true,true,true]; rerenderDow(); });
  back.querySelector("#mWeekdays").addEventListener("click", () => { draft.days = [false,true,true,true,true,true,false]; rerenderDow(); });
  back.querySelector("#mWeekends").addEventListener("click", () => { draft.days = [true,false,false,false,false,false,true]; rerenderDow(); });
  back.querySelector("#mNone").addEventListener("click", () => { draft.days = [false,false,false,false,false,false,false]; rerenderDow(); });

  mClose.addEventListener("click", close);
  mCancel.addEventListener("click", close);

  // click outside closes
  back.addEventListener("click", (e) => { if (e.target === back) close(); });

  mCreate.addEventListener("click", () => {
    const daysChecked = draft.days.some(Boolean);
    if (!daysChecked) {
      alert("Please select at least one day for this task.");
      return;
    }

    const t = {
      id: makeId(),
      title: (mTitle.value || "New Task").trim(),
      description: (mDesc.value || "").trim(),
      schedule: { days: [...draft.days], time: mTime.value || "" },
      steps: [
        { id: makeId(), text: "Step 1" }
      ],
      progress: {},
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    state.tasks.unshift(t);
    selectedTaskId = t.id;

    // Switch to Today view so it feels like a real plan for the day
    viewMode = "today";

    persist();
    render();
    close();
  });

  // focus title
  setTimeout(() => mTitle.focus(), 0);
}

// ----------------------
// Progress Helpers (per-day)
// ----------------------
function todayKey() {
  const d = new Date();
  // local YYYY-MM-DD
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getDoneSet(t, dateKey) {
  t.progress ??= {};
  t.progress[dateKey] ??= { doneStepIds: [] };
  return new Set(t.progress[dateKey].doneStepIds ?? []);
}

function setDoneSet(t, dateKey, set) {
  t.progress ??= {};
  t.progress[dateKey] = { doneStepIds: Array.from(set) };
}

function countDoneSteps(t, dateKey) {
  const set = getDoneSet(t, dateKey);
  // only count ids that still exist as steps
  const stepIds = new Set(t.steps.map(s => s.id));
  let count = 0;
  for (const id of set) if (stepIds.has(id)) count++;
  return count;
}

function isCompletedOnDate(t, dateKey) {
  if (!t.steps || t.steps.length === 0) return false;
  return countDoneSteps(t, dateKey) >= t.steps.length;
}

function cleanupProgressAfterStepChange(t) {
  // Remove stale doneStepIds that no longer exist as steps
  const valid = new Set(t.steps.map(s => s.id));
  for (const k of Object.keys(t.progress ?? {})) {
    const ids = new Set((t.progress[k]?.doneStepIds ?? []).filter(id => valid.has(id)));
    t.progress[k] = { doneStepIds: Array.from(ids) };
  }
}

function summarizeSchedule(t, todayDow) {
  const days = t.schedule?.days ?? [true,true,true,true,true,true,true];
  const chosen = days.map((v,i) => v ? DOW[i] : "").filter(Boolean).join(" ");
  const time = t.schedule?.time ? ` @ ${t.schedule.time}` : "";
  const dueToday = days[todayDow] ? " • due today" : "";
  return `Days: ${chosen || "none"}${time}${dueToday}`;
}

// ----------------------
// Toast / Banner (A + banner)
// ----------------------
function ensureToast() {
  if (document.getElementById("apToast")) return;

  // inject minimal CSS for focus + toast (keeps this change isolated to app.js)
  if (!document.getElementById("apToastStyle")) {
    const style = document.createElement("style");
    style.id = "apToastStyle";
    style.textContent = `
      /* Toast banner positioning */
      /* TWEAK: if the toast overlaps the header, increase --apToastTop (e.g. 72, 80, 92) */
      :root{ --apToastTop:72px; --apToastPadX:12px; }
      #apToastWrap{ position: fixed; left:0; right:0; top: var(--apToastTop); z-index: 99999; padding: 10px var(--apToastPadX); pointer-events:none; }
      .apToast{ max-width:1100px; margin:0 auto; border:1px solid rgba(31,41,55,0.9); background:rgba(15,23,42,0.95); border-radius:14px; padding:10px 12px; display:none; align-items:center; justify-content:space-between; gap:10px; box-shadow: 0 20px 60px rgba(0,0,0,0.25); pointer-events:auto; }
      .apToast.show{ display:flex; }
      .apToastText{ font-weight:700; }
      .apToastActions{ display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
      .apToastBtn{ border:1px solid rgba(31,41,55,0.9); background:rgba(2,6,23,0.35); color:#e5e7eb; padding:8px 10px; border-radius:10px; cursor:pointer; font-weight:700; }
      .apToastBtn.danger{ border-color:#3f1b1b; background:#1b0c0c; }
      .apFocusPill{ display:inline-block; margin-top:6px; margin-bottom:6px; border:1px solid rgba(31,41,55,0.9); background:rgba(34,197,94,0.12); border-radius:999px; padding:6px 10px; font-size:12px; font-weight:900; letter-spacing:.08em; }
      .apNext{ margin-top:10px; padding:10px 12px; border:1px solid rgba(31,41,55,0.9); background:rgba(2,6,23,0.25); border-radius:14px; font-weight:800; }
      .apNextText{ font-weight:700; }
    `;
    document.head.appendChild(style);
  }

  const wrap = document.createElement("div");
  wrap.id = "apToastWrap";
  wrap.innerHTML = `
    <div id="apToast" class="apToast">
      <div id="apToastText" class="apToastText"></div>
      <div class="apToastActions">
        <button id="apToastStop" class="apToastBtn danger" type="button">Stop</button>
        <button id="apToastDismiss" class="apToastBtn" type="button">Dismiss</button>
      </div>
    </div>
  `;

  // Insert directly under the sticky topbar
  const topbar = document.querySelector(".topbar");
  if (topbar?.parentNode) topbar.parentNode.insertBefore(wrap, topbar.nextSibling);
  else document.body.prepend(wrap);

  document.getElementById("apToastStop").addEventListener("click", () => stopFocus());
  document.getElementById("apToastDismiss").addEventListener("click", () => dismissBanner());
}

function showBanner(text, opts) {
  const { showStop, durationMs, kind } = {
    showStop: false,
    durationMs: 2600,
    kind: "normal",
    ...(opts ?? {})
  };

  bannerKind = kind;
  bannerText = text;
  bannerShowStop = !!showStop;
  bannerVisible = true;

  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    hideBanner();
  }, durationMs);

  renderToast();
}

function hideBanner() {
  bannerVisible = false;
  renderToast();
}

function renderToast() {
  const toast = document.getElementById("apToast");
  if (!toast) return;

  const textEl = document.getElementById("apToastText");
  const btnStop = document.getElementById("apToastStop");

  textEl.textContent = bannerText || "";
  btnStop.style.display = bannerShowStop ? "inline-block" : "none";

  toast.classList.toggle("show", bannerVisible);
}

function dismissBanner() {
  // Only persist "don't nag" when user explicitly dismisses the install hint.
  if (bannerKind === "install") {
    try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch {}
  }
  hideBanner();
}

function maybeShowInstallBanner() {
  if (!isIosSafari()) return;
  if (isInStandaloneMode()) return;

  // Don't nag too often
  try {
    const last = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || "0");
    const minMs = INSTALL_SNOOZE_DAYS * 24 * 60 * 60 * 1000;
    if (Date.now() - last < minMs) return;
  } catch { /* ignore */ }

  showBanner("Install this app: Share → Add to Home Screen", { kind: "install", durationMs: INSTALL_BANNER_MS });
}

function isInStandaloneMode() {
  // iOS Safari uses navigator.standalone; others support display-mode media query.
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
         (window.navigator && window.navigator.standalone === true);
}

function isIosSafari() {
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isWebKit = /WebKit/.test(ua);
  const isNotOtherIOSBrowser = !/(CriOS|FxiOS|EdgiOS|OPiOS)/.test(ua);
  return isIOS && isWebKit && isNotOtherIOSBrowser;
}

// ----------------------
// Escaping
// ----------------------
function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(str) {
  return escapeHtml(str).replaceAll('"', "&quot;");
}
