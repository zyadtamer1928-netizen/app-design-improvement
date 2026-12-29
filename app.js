/* =========================================================
   StudyFlow — app.js
   Plain JavaScript, no libraries. The file is split into
   numbered sections; each function does one small job.

   1. Constants and app state
   2. Date and formatting helpers
   3. Saving and loading (localStorage)
   4. File storage (IndexedDB)
   5. Calendar
   6. Tasks: add, toggle, delete, render
   7. File attachments (UI)
   8. Reminders and notifications
   9. Settings panel
   10. Start-up
   ========================================================= */
'use strict';

/* ---------- 1. Constants and app state ---------- */

const STORAGE_KEYS = {
  tasks: 'studyflow.tasks',
  settings: 'studyflow.settings',
  sentReminders: 'studyflow.sentReminders',
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

// File types we accept, checked by file extension
const ALLOWED_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt', 'md', 'rtf', 'odt', 'odp', 'csv',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg',
];

const CATEGORY_LABELS = { exam: 'Exam', hw: 'HW', project: 'Project' };

// The two browser reminders we send for each task
const REMINDER_RULES = [
  { key: '1d', before: DAY, text: 'is due in 1 day' },
  { key: '1h', before: HOUR, text: 'is due in 1 hour' },
];

// Small stroke icons, reused when building task rows
const ICONS = {
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
  trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
  paperclip: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
  file: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  close: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
};

// Everything the app remembers while it runs
let tasks = [];                     // [{ id, name, category, due (ms), done, fileIds: [] }]
let settings = { remindersEnabled: true, notificationsAsked: false };
let sentReminders = {};             // { "taskId:1h": true } — reminders already sent
let fileInfo = {};                  // fileId -> { name, size, type } (cached from IndexedDB)
let pendingFiles = [];              // File objects chosen in the add form, not saved yet
let attachTargetTaskId = null;      // which task the file picker is for (null = add form)
let calendarView = 'month';         // 'month', 'week' or 'day'
let taskFilter = 'open';            // task list: 'open', 'all' or 'done'
let selectedDate = startOfDay(new Date());
let viewDate = startOfMonth(selectedDate); // the month shown in month view
let dismissedReminderId = null;     // task id hidden by "Dismiss"
let lastRenderedDay = toDateKey(new Date());

// Shortcut for document.querySelector
const $ = (selector) => document.querySelector(selector);

/* ---------- 2. Date and formatting helpers ---------- */

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

// Monday of the week that contains `date` (weeks start on Monday)
function startOfWeek(date) {
  const daysSinceMonday = (date.getDay() + 6) % 7;
  return addDays(date, -daysSinceMonday);
}

function isSameDay(a, b) {
  return toDateKey(a) === toDateKey(b);
}

// "2026-12-08" using local time (what <input type="date"> uses)
function toDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// "2026-12-08" -> Date at local midnight
function fromDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatTime(date) {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// "Due Tomorrow, 4:00 PM" or "Due Mon, Dec 14, 9:00 AM"
function formatDue(dueMs) {
  const due = new Date(dueMs);
  const today = startOfDay(new Date());
  let day;
  if (isSameDay(due, today)) day = 'Today';
  else if (isSameDay(due, addDays(today, 1))) day = 'Tomorrow';
  else if (isSameDay(due, addDays(today, -1))) day = 'Yesterday';
  else {
    const options = { weekday: 'short', month: 'short', day: 'numeric' };
    if (due.getFullYear() !== today.getFullYear()) options.year = 'numeric';
    day = due.toLocaleDateString('en-US', options);
  }
  return `Due ${day}, ${formatTime(due)}`;
}

// "in 45 min", "in 3h 20m", "in 5 days" or "Overdue"
function formatCountdown(dueMs, now = Date.now()) {
  const diff = dueMs - now;
  if (diff <= 0) return 'Overdue';
  if (diff < HOUR) return `in ${Math.max(1, Math.floor(diff / MINUTE))} min`;
  if (diff < DAY) {
    const hours = Math.floor(diff / HOUR);
    const minutes = Math.floor((diff % HOUR) / MINUTE);
    return `in ${hours}h ${minutes}m`;
  }
  const days = Math.round(diff / DAY);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}

// 1234567 -> "1.2 MB"
function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Makes text safe to put inside HTML (stops "<b>" in a task name from becoming bold)
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- 3. Saving and loading (localStorage) ---------- */

function saveTasks() {
  localStorage.setItem(STORAGE_KEYS.tasks, JSON.stringify(tasks));
}

// Returns true if tasks were found, false on the very first visit
function loadTasks() {
  const raw = localStorage.getItem(STORAGE_KEYS.tasks);
  if (raw === null) return false;
  try {
    const parsed = JSON.parse(raw);
    tasks = Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    tasks = [];
  }
  // Make sure older or edited data always has a fileIds list
  tasks.forEach((task) => { if (!Array.isArray(task.fileIds)) task.fileIds = []; });
  return true;
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings));
    if (saved) settings = { ...settings, ...saved };
  } catch (error) { /* keep defaults */ }
}

function saveSentReminders() {
  localStorage.setItem(STORAGE_KEYS.sentReminders, JSON.stringify(sentReminders));
}

function loadSentReminders() {
  try {
    sentReminders = JSON.parse(localStorage.getItem(STORAGE_KEYS.sentReminders)) || {};
  } catch (error) {
    sentReminders = {};
  }
}

// Example tasks for the very first visit, with dates relative to today
function createStarterTasks() {
  const now = new Date();
  const today = startOfDay(now);
  const at = (daysFromToday, hour, minute = 0) => {
    const d = addDays(today, daysFromToday);
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
  };
  const inAboutAnHour = new Date(now.getTime() + HOUR);
  inAboutAnHour.setSeconds(0, 0);

  const starter = [
    { name: 'Physics HW', category: 'hw', due: inAboutAnHour.getTime() },
    { name: 'Chemistry HW', category: 'hw', due: at(1, 16) },
    { name: 'Math Exam', category: 'exam', due: at(7, 9) },
    { name: 'English Exam', category: 'exam', due: at(14, 10) },
  ];
  tasks = starter.map((t) => ({ ...t, id: makeId('task'), done: false, fileIds: [] }));
  saveTasks();
}

/* ---------- 4. File storage (IndexedDB) ----------
   localStorage only holds a few MB of text, so the files themselves
   live in IndexedDB. Tasks only keep the file IDs. */

const DB_NAME = 'studyflow';
const FILE_STORE = 'files';
let dbPromise = null;

// Opens (and on first use, creates) the database. Re-uses one connection.
function openDatabase() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(FILE_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

// Runs one request in a transaction and resolves when it is committed
function runFileRequest(mode, makeRequest) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(FILE_STORE, mode);
    const request = makeRequest(transaction.objectStore(FILE_STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  }));
}

// Saves a File and returns its new id
async function saveFile(file) {
  const id = makeId('file');
  const record = { id, name: file.name, type: file.type, size: file.size, blob: file };
  await runFileRequest('readwrite', (store) => store.put(record));
  fileInfo[id] = { name: file.name, size: file.size, type: file.type };
  return id;
}

// Returns { id, name, type, size, blob } or undefined
function getFile(id) {
  return runFileRequest('readonly', (store) => store.get(id));
}

async function deleteFile(id) {
  await runFileRequest('readwrite', (store) => store.delete(id));
  delete fileInfo[id];
}

// Loads name/size/type of every stored file so chips can be drawn quickly
async function loadFileInfo() {
  const records = await runFileRequest('readonly', (store) => store.getAll());
  fileInfo = {};
  records.forEach((r) => { fileInfo[r.id] = { name: r.name, size: r.size, type: r.type }; });
}

/* ---------- 5. Calendar ----------
   Three views: month (grid with task chips),
   week and day (hour grid). */

const HOUR_HEIGHT = 48;      // px per hour in week/day view (matches style.css)
const MONTH_MAX_CHIPS = 3;   // chips per month cell before "+N more"
const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
let dragTaskId = null;       // task being dragged to a new day

// The 42 days (6 weeks) shown in month view, starting on a Monday
function getMonthDays(monthDate) {
  const first = startOfWeek(startOfMonth(monthDate));
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

// The 7 days of the week containing `date`
function getWeekDays(date) {
  const first = startOfWeek(date);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

// All tasks due on a "2026-12-08" day, soonest first
function tasksForDay(key) {
  return tasks.filter((t) => toDateKey(new Date(t.due)) === key).sort((a, b) => a.due - b.due);
}

function minutesOfDay(ms) {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

// 570 -> "09:30" (the format <input type="time"> uses)
function minutesToTimeValue(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

// "9a", "4:30p" — short enough for a month cell
function shortTime(ms) {
  const d = new Date(ms);
  const suffix = d.getHours() < 12 ? 'a' : 'p';
  const hour = d.getHours() % 12 || 12;
  const minutes = d.getMinutes();
  return minutes ? `${hour}:${String(minutes).padStart(2, '0')}${suffix}` : `${hour}${suffix}`;
}

function longDayLabel(day) {
  return day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

// One task chip. Used by the month, week and day views.
function chipHtml(task, extraClass = '', style = '') {
  const label = escapeHtml(`${task.name}, ${CATEGORY_LABELS[task.category] || ''}, ${formatDue(task.due)}${task.done ? ', done' : ''}`);
  return `<button type="button" class="ev ev-${task.category} ${task.done ? 'is-done' : ''} ${extraClass}"
    ${style ? `style="${style}"` : ''} data-task-id="${task.id}" draggable="true" title="${label}" aria-label="${label}">
    <span class="ev-dot" aria-hidden="true"></span><span class="ev-title">${escapeHtml(task.name)}</span><span class="ev-time">${formatTime(new Date(task.due))}</span>
  </button>`;
}

/* ----- Month view ----- */
function monthViewHtml(days) {
  const today = new Date();
  const visibleKeys = days.map(toDateKey);
  // Only one day number is in the Tab order; arrow keys move between days
  let focusKey = toDateKey(selectedDate);
  if (!visibleKeys.includes(focusKey)) focusKey = toDateKey(viewDate);

  const head = WEEKDAY_SHORT.map((d) => `<div class="mv-weekday">${d}</div>`).join('');
  const cells = days.map((day) => {
    const key = toDateKey(day);
    const list = tasksForDay(key);
    const limit = list.length > MONTH_MAX_CHIPS ? MONTH_MAX_CHIPS - 1 : list.length;
    const hidden = list.length - limit;
    const isToday = isSameDay(day, today);
    const isSelected = isSameDay(day, selectedDate);
    const isOther = day.getMonth() !== viewDate.getMonth();
    const open = list.filter((t) => !t.done).length;
    const label = longDayLabel(day) + (isToday ? ', today' : '') + (open ? `, ${open} due` : '');
    const classes = ['mv-cell', isOther && 'is-other', isToday && 'is-today', isSelected && 'is-selected']
      .filter(Boolean).join(' ');

    return `<div class="${classes}" data-date="${key}">
      <div class="mv-cell-top">
        <button type="button" class="mv-num" data-date="${key}" tabindex="${key === focusKey ? 0 : -1}"
          aria-label="${label}" aria-pressed="${isSelected}" ${isToday ? 'aria-current="date"' : ''}>${day.getDate()}</button>
        <button type="button" class="mv-add" data-date="${key}" tabindex="-1" aria-label="Add a task on ${longDayLabel(day)}">+</button>
      </div>
      <div class="mv-events">
        ${list.slice(0, limit).map((t) => chipHtml(t)).join('')}
        ${hidden ? `<button type="button" class="ev-more" data-date="${key}">+${hidden} more</button>` : ''}
      </div>
    </div>`;
  }).join('');

  return `<div class="mv"><div class="mv-head">${head}</div><div class="mv-grid">${cells}</div></div>`;
}

/* ----- Week and day views (hour grid) ----- */

// Places chips that would overlap side by side ("lanes")
function layoutDay(list) {
  const BLOCK_MINUTES = 50; // how tall a chip is, in minutes
  const laneEnds = [];
  const items = list.map((task) => {
    const start = minutesOfDay(task.due);
    let lane = laneEnds.findIndex((end) => end <= start);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
    laneEnds[lane] = start + BLOCK_MINUTES;
    return { task, start, lane };
  });
  items.forEach((item) => { item.lanes = laneEnds.length; });
  return items;
}

function timeGridHtml(days) {
  const today = new Date();
  const columnsStyle = `grid-template-columns: var(--tg-gutter) repeat(${days.length}, minmax(0, 1fr))`;

  const head = days.map((day) => {
    const key = toDateKey(day);
    const open = tasksForDay(key).filter((t) => !t.done).length;
    const classes = ['tg-dayhead', isSameDay(day, today) && 'is-today', isSameDay(day, selectedDate) && 'is-selected']
      .filter(Boolean).join(' ');
    return `<button type="button" class="${classes}" data-date="${key}" aria-label="Open ${longDayLabel(day)}${open ? `, ${open} due` : ''}">
      <span class="tg-dow">${day.toLocaleDateString('en-US', { weekday: 'short' })}</span>
      <span class="tg-date">${day.getDate()}</span>
    </button>`;
  }).join('');

  const gutter = Array.from({ length: 24 }, (_, hour) => {
    const label = hour === 0 ? '' : new Date(2000, 0, 1, hour).toLocaleTimeString('en-US', { hour: 'numeric' });
    return `<div class="tg-hour"><span>${label}</span></div>`;
  }).join('');

  const columns = days.map((day) => {
    const key = toDateKey(day);
    const isToday = isSameDay(day, today);
    const chips = layoutDay(tasksForDay(key)).map(({ task, start, lane, lanes }) => {
      const top = (start / 60) * HOUR_HEIGHT;
      const style = `top:${top}px;left:calc(${(lane * 100) / lanes}% + 2px);width:calc(${100 / lanes}% - 4px)`;
      return chipHtml(task, 'ev-block', style);
    }).join('');
    const nowLine = isToday
      ? `<div class="tg-now" style="top:${(minutesOfDay(Date.now()) / 60) * HOUR_HEIGHT}px" aria-hidden="true"></div>`
      : '';
    return `<div class="tg-col ${isToday ? 'is-today' : ''}" data-date="${key}"
      title="Click a time to plan a task then">${chips}${nowLine}</div>`;
  }).join('');

  return `<div class="tg">
    <div class="tg-headrow" style="${columnsStyle}"><div class="tg-corner"></div>${head}</div>
    <div class="tg-scroll">
      <div class="tg-body" style="${columnsStyle};height:${24 * HOUR_HEIGHT}px">
        <div class="tg-gutter">${gutter}</div>${columns}
      </div>
    </div>
  </div>`;
}

// Scroll the hour grid to just before the first task (or 7 AM)
function scrollTargetHour(days) {
  const hours = days.flatMap((d) => tasksForDay(toDateKey(d))).map((t) => new Date(t.due).getHours());
  return Math.max(0, Math.min(8, ...hours) - 1);
}

/* ----- Drawing the current view ----- */
function getCalendarTitle(days) {
  if (calendarView === 'month') {
    return viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  if (calendarView === 'day') {
    return selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  const first = days[0];
  const last = days[days.length - 1];
  const month = (d) => d.toLocaleDateString('en-US', { month: 'short' });
  const sameYear = first.getFullYear() === last.getFullYear();
  if (sameYear && first.getMonth() === last.getMonth()) {
    return `${month(first)} ${first.getDate()} – ${last.getDate()}, ${last.getFullYear()}`;
  }
  const from = `${month(first)} ${first.getDate()}${sameYear ? '' : `, ${first.getFullYear()}`}`;
  return `${from} – ${month(last)} ${last.getDate()}, ${last.getFullYear()}`;
}

function renderCalendar() {
  const body = $('#calendar-body');
  let days;

  if (calendarView === 'month') {
    days = getMonthDays(viewDate);
    body.innerHTML = monthViewHtml(days);
  } else {
    days = calendarView === 'week' ? getWeekDays(selectedDate) : [selectedDate];
    const oldScroller = body.querySelector('.tg-scroll');
    const previousScroll = oldScroller ? oldScroller.scrollTop : null;
    body.innerHTML = timeGridHtml(days);
    body.querySelector('.tg-scroll').scrollTop = previousScroll ?? Math.max(0, scrollTargetHour(days) * HOUR_HEIGHT - 12);
  }

  body.dataset.view = calendarView;
  $('#calendar-title').textContent = getCalendarTitle(days);
  $('#view-select').value = calendarView;
  const unit = { month: 'month', week: 'week', day: 'day' }[calendarView];
  $('#prev-period').setAttribute('aria-label', `Previous ${unit}`);
  $('#next-period').setAttribute('aria-label', `Next ${unit}`);
}

// Moves the "now" line in week/day view without redrawing
function updateNowLine() {
  const line = $('#calendar-body .tg-now');
  if (line) line.style.top = `${(minutesOfDay(Date.now()) / 60) * HOUR_HEIGHT}px`;
}

/* ----- Navigation ----- */

// Selects a day, puts it in the add-task form, and optionally focuses it
function selectDate(date, shouldFocus = false) {
  selectedDate = startOfDay(date);
  viewDate = startOfMonth(selectedDate);
  $('#task-date').value = toDateKey(selectedDate);
  renderCalendar();
  if (shouldFocus) focusSelectedDay();
}

function focusSelectedDay() {
  const button = $(`#calendar-body .mv-num[data-date="${toDateKey(selectedDate)}"]`);
  if (button) button.focus();
}

// Arrow buttons: one month, week, day or 30 days at a time
function changePeriod(direction) {
  if (calendarView === 'month') {
    viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + direction, 1);
    renderCalendar();
  } else {
    const step = { week: 7, day: 1 }[calendarView];
    selectDate(addDays(selectedDate, step * direction));
  }
}

function goToToday() {
  selectDate(new Date());
}

function setCalendarView(view) {
  calendarView = view;
  viewDate = startOfMonth(selectedDate);
  renderCalendar();
}

/* ----- Clicks and keys inside the calendar ----- */

// Minutes from midnight under the pointer in an hour-grid column, snapped to 15 min
function slotMinutes(event, column) {
  const y = event.clientY - column.getBoundingClientRect().top;
  const minutes = Math.round(((y / HOUR_HEIGHT) * 60) / 15) * 15;
  return Math.max(0, Math.min(24 * 60 - 15, minutes));
}

function handleCalendarClick(event) {
  const target = event.target;

  const chip = target.closest('[data-task-id]');
  if (chip) { focusTask(chip.dataset.taskId); return; }

  // "+N more" or a week-day header opens that day
  const opener = target.closest('.ev-more, .tg-dayhead');
  if (opener) {
    selectDate(fromDateKey(opener.dataset.date));
    setCalendarView('day');
    return;
  }

  const add = target.closest('.mv-add');
  if (add) {
    selectDate(fromDateKey(add.dataset.date));
    openTaskDialog(add);
    return;
  }

  // Clicking an empty time in week/day view sets the form's date and time
  const column = target.closest('.tg-col');
  if (column) {
    const minutes = slotMinutes(event, column);
    selectDate(fromDateKey(column.dataset.date));
    $('#task-time').value = minutesToTimeValue(minutes);
    const when = new Date(fromDateKey(column.dataset.date).setHours(0, minutes));
    openTaskDialog(column);
    showFormMessage(`Planning for ${formatDue(when.getTime()).replace('Due ', '')}.`);
    return;
  }

  const cell = target.closest('.mv-cell');
  if (cell) selectDate(fromDateKey(cell.dataset.date), true);
}

// Arrow keys move between days in month view, like a date picker
function handleCalendarKeydown(event) {
  const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (!(event.key in moves) || !event.target.matches('.mv-num')) return;
  event.preventDefault();
  const current = fromDateKey(event.target.dataset.date);
  selectDate(addDays(current, moves[event.key]), true);
}

/* ----- Drag a task to another day (or time) ----- */
function handleDragStart(event) {
  const chip = event.target.closest('[data-task-id]');
  if (!chip) return;
  dragTaskId = chip.dataset.taskId;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', dragTaskId);
  chip.classList.add('is-dragging');
}

function getDropTarget(event) {
  return event.target.closest('.mv-cell, .tg-col');
}

function handleDragOver(event) {
  if (!dragTaskId) return;
  const target = getDropTarget(event);
  if (!target) return;
  event.preventDefault();
  document.querySelectorAll('.is-drop').forEach((el) => { if (el !== target) el.classList.remove('is-drop'); });
  target.classList.add('is-drop');
}

function handleDragEnd() {
  dragTaskId = null;
  document.querySelectorAll('.is-drop, .is-dragging').forEach((el) => el.classList.remove('is-drop', 'is-dragging'));
}

function handleDrop(event) {
  const target = getDropTarget(event);
  const task = dragTaskId && findTask(dragTaskId);
  if (!target || !task) return;
  event.preventDefault();

  const newDue = fromDateKey(target.dataset.date);
  if (target.classList.contains('tg-col')) {
    const minutes = slotMinutes(event, target); // week/day: the time you dropped on
    newDue.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  } else {
    const old = new Date(task.due);           // month: keep the same time
    newDue.setHours(old.getHours(), old.getMinutes(), 0, 0);
  }
  handleDragEnd();
  if (newDue.getTime() === task.due) return;

  task.due = newDue.getTime();
  // The deadline changed, so its reminders should fire again
  REMINDER_RULES.forEach((rule) => { delete sentReminders[`${task.id}:${rule.key}`]; });
  saveSentReminders();
  saveTasks();
  renderAll();
  showFormMessage(`Moved "${task.name}" to ${formatDue(task.due).replace('Due ', '')}.`);
}

/* ---------- 6. Tasks: add, toggle, delete, render ---------- */

// Unfinished tasks first (soonest due first), then finished tasks
function getSortedTasks() {
  const byDue = (a, b) => a.due - b.due;
  const open = tasks.filter((t) => !t.done).sort(byDue);
  const done = tasks.filter((t) => t.done).sort(byDue);
  return [...open, ...done];
}

function findTask(id) {
  return tasks.find((t) => t.id === id);
}

// Messages show inside the New task window when it's open, otherwise as a toast
let toastTimer = null;
function showFormMessage(text, isError = false) {
  const message = $('#form-message');
  const dialogOpen = !$('#task-dialog').hidden;
  message.textContent = dialogOpen ? text : '';
  message.classList.toggle('is-error', isError);
  if (!dialogOpen && text) showToast(text, isError);
}

function showToast(text, isError = false, action = null) {
  const toast = $('#toast');
  toast.textContent = '';
  const message = document.createElement('span');
  message.textContent = text;
  toast.appendChild(message);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = action.label;
    button.addEventListener('click', () => { toast.hidden = true; action.run(); });
    toast.appendChild(button);
  }
  toast.classList.toggle('is-error', isError);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, action ? 5000 : (isError ? 6000 : 3000));
}

/* ----- New task window ----- */
let taskDialogOpener = null;

function openTaskDialog(opener) {
  taskDialogOpener = opener || document.activeElement;
  const dialog = $('#task-dialog');
  if (dialog.hidden) {
    $('#form-message').textContent = '';
    dialog.hidden = false;
    document.body.classList.add('has-preview');
  }
  $('#task-dialog-title').textContent = `New task · ${selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`;
  $('#task-name').focus();
}

function closeTaskDialog(returnFocus = true) {
  const dialog = $('#task-dialog');
  if (dialog.hidden) return;
  dialog.hidden = true;
  document.body.classList.remove('has-preview');
  $('#task-name').removeAttribute('aria-invalid');
  $('#form-message').textContent = '';
  if (returnFocus && taskDialogOpener && document.contains(taskDialogOpener)) taskDialogOpener.focus();
  taskDialogOpener = null;
}

// Keeps Tab inside the window while it's open
function trapFocus(event, container) {
  if (event.key !== 'Tab') return;
  const items = [...container.querySelectorAll('button, input, select, a[href]')].filter((el) => !el.disabled && el.offsetParent);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

async function addTask(event) {
  event.preventDefault();
  const nameInput = $('#task-name');
  const name = nameInput.value.trim();
  const dateValue = $('#task-date').value;
  const timeValue = $('#task-time').value || '23:59';

  // Don't allow an empty task name
  if (!name) {
    nameInput.setAttribute('aria-invalid', 'true');
    showFormMessage('Please give the task a name.', true);
    nameInput.focus();
    return;
  }
  if (!dateValue) {
    showFormMessage('Please choose a due date.', true);
    $('#task-date').focus();
    return;
  }

  const [hours, minutes] = timeValue.split(':').map(Number);
  const due = fromDateKey(dateValue);
  due.setHours(hours, minutes, 0, 0);

  // Save chosen files into IndexedDB first, then keep only their ids
  const fileIds = [];
  try {
    for (const file of pendingFiles) fileIds.push(await saveFile(file));
  } catch (error) {
    showFormMessage('Sorry, the files could not be saved. Try again.', true);
    return;
  }

  tasks.push({
    id: makeId('task'),
    name,
    category: $('#task-category').value,
    due: due.getTime(),
    done: false,
    fileIds,
  });
  saveTasks();

  // Reset the form, but keep category/date/time for adding similar tasks quickly
  nameInput.value = '';
  nameInput.removeAttribute('aria-invalid');
  pendingFiles = [];
  renderPendingFiles();
  closeTaskDialog();
  showFormMessage(`Added "${name}".`);
  renderAll();
  focusTask(tasks[tasks.length - 1].id);
}

// Ticks or unticks a task. The list updates instantly: in "To do" a finished task
// disappears straight away, and a toast offers Undo.
function toggleTask(id, { undoable = true } = {}) {
  const task = findTask(id);
  if (!task) return;

  // Where focus should go if this row leaves the list
  const rows = [...document.querySelectorAll('#task-list .task')];
  const index = rows.findIndex((row) => row.dataset.id === id);
  const hadFocus = index !== -1 && rows[index].contains(document.activeElement);
  const neighbour = rows[index + 1] || rows[index - 1];

  task.done = !task.done;
  saveTasks();
  renderAll();

  if (hadFocus) {
    const same = $(`#task-list [data-id="${id}"] input[type="checkbox"]`);
    const next = neighbour && $(`#task-list [data-id="${neighbour.dataset.id}"] input[type="checkbox"]`);
    (same || next || $('#new-task-button')).focus();
  }

  if (undoable) {
    showToast(task.done ? `Done: ${task.name}` : `Back to do: ${task.name}`, false, {
      label: 'Undo',
      run: () => toggleTask(id, { undoable: false }),
    });
  }
}

async function deleteTask(id) {
  const task = findTask(id);
  if (!task) return;

  // Remember where focus should go after the row disappears
  const sorted = getSortedTasks();
  const index = sorted.findIndex((t) => t.id === id);
  const next = sorted[index + 1] || sorted[index - 1];

  tasks = tasks.filter((t) => t.id !== id);
  saveTasks();
  renderAll();

  // Remove its files from IndexedDB too
  await Promise.all(task.fileIds.map((fileId) => deleteFile(fileId).catch(() => {})));

  const focusTarget = next && $(`#task-list [data-id="${next.id}"] input[type="checkbox"]`);
  (focusTarget || $('#new-task-button')).focus();
}

async function clearCompletedTasks() {
  const completed = tasks.filter((t) => t.done);
  const fileIds = completed.flatMap((t) => t.fileIds);
  tasks = tasks.filter((t) => !t.done);
  saveTasks();
  renderAll();
  await Promise.all(fileIds.map((id) => deleteFile(id).catch(() => {})));
  $('#settings-message').textContent = completed.length
    ? `Cleared ${completed.length} completed ${completed.length === 1 ? 'task' : 'tasks'}.`
    : 'No completed tasks to clear.';
}

function renderTaskCount() {
  const left = tasks.filter((t) => !t.done).length;
  $('#tasks-count').textContent =
    left === 0 ? (tasks.length ? 'All done' : 'No tasks') : `${left} ${left === 1 ? 'task' : 'tasks'} left`;
  $('#clear-completed').disabled = !tasks.some((t) => t.done);
}

// HTML for one task row
function taskRowHtml(task) {
  const name = escapeHtml(task.name);
  const countdown = task.done ? 'Done' : formatCountdown(task.due);
  const isOverdue = !task.done && countdown === 'Overdue';
  const fileCount = task.fileIds.length;
  const fileChips = task.fileIds.map((fileId) => fileChipHtml(fileId)).join('');

  return `<li class="task ${task.done ? 'is-done' : ''}" data-id="${task.id}" data-cat="${task.category}">
    <label class="checkbox">
      <input type="checkbox" ${task.done ? 'checked' : ''} aria-label="Mark ${name} as ${task.done ? 'not done' : 'done'}">
      <span class="checkbox-box">${ICONS.check}</span>
    </label>
    <span class="task-time">${formatTime(new Date(task.due))}</span>
    <div class="task-main">
      <span class="task-name">${name}</span>
    </div>
    <div class="task-meta">
      <span class="task-countdown ${isOverdue ? 'is-overdue' : ''}" data-due="${task.due}">${countdown}</span>
      <span class="pill pill-${task.category}">${CATEGORY_LABELS[task.category] || task.category}</span>
      <button type="button" class="icon-btn attach-btn" aria-label="Attach file to ${name}${fileCount ? ` (${fileCount} attached)` : ''}">
        ${ICONS.paperclip}${fileCount ? `<span class="attach-count" aria-hidden="true">${fileCount}</span>` : ''}
      </button>
      <button type="button" class="icon-btn delete-btn" aria-label="Delete ${name}">${ICONS.trash}</button>
    </div>
    <ul class="file-chips" aria-label="Files attached to ${name}">${fileChips}</ul>
  </li>`;
}

function taskMatchesFilter(task) {
  if (taskFilter === 'open') return !task.done;
  if (taskFilter === 'done') return task.done;
  return true;
}

function setTaskFilter(filter) {
  taskFilter = filter;
  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  });
  renderTasks();
}

// ["Today", "Sat, Dec 12"] or ["Monday", "Dec 14"]
function groupLabel(key) {
  const day = fromDateKey(key);
  const today = startOfDay(new Date());
  const full = day.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  if (isSameDay(day, today)) return ['Today', full];
  if (isSameDay(day, addDays(today, 1))) return ['Tomorrow', full];
  if (isSameDay(day, addDays(today, -1))) return ['Yesterday', full];
  const options = { month: 'short', day: 'numeric' };
  if (day.getFullYear() !== today.getFullYear()) options.year = 'numeric';
  return [day.toLocaleDateString('en-US', { weekday: 'long' }), day.toLocaleDateString('en-US', options)];
}


// The list is grouped by day, like an agenda: Overdue, Today, Tomorrow...
function renderTasks() {
  const list = $('#task-list');
  const now = Date.now();
  const visible = tasks.filter(taskMatchesFilter).sort((a, b) => a.due - b.due);

  const groups = new Map();
  visible.forEach((task) => {
    const key = !task.done && task.due <= now ? 'overdue' : toDateKey(new Date(task.due));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(task);
  });
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === 'overdue') return -1;
    if (b === 'overdue') return 1;
    return a < b ? -1 : 1;
  });

  list.innerHTML = keys.map((key) => {
    const items = groups.get(key);
    const [title, sub] = key === 'overdue' ? ['Overdue', 'Past the deadline'] : groupLabel(key);
    return `<li class="task-group ${key === 'overdue' ? 'is-overdue' : ''}">
      <div class="group-head">
        <span class="group-title">${title}</span>
        <span class="group-sub">${sub}</span>
        <span class="group-count">${items.length}</span>
      </div>
      <ul class="group-items" aria-label="${title}, ${sub}">${items.map(taskRowHtml).join('')}</ul>
    </li>`;
  }).join('');

  renderTaskCount();
}

// Clicking a task in the calendar scrolls to it in the list and highlights it
function focusTask(id) {
  const task = findTask(id);
  if (!task) return;
  if (!taskMatchesFilter(task)) setTaskFilter('all');
  const row = $(`#task-list [data-id="${id}"]`);
  if (!row) return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  row.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
  row.classList.remove('is-flash');
  void row.offsetWidth; // restart the highlight animation
  row.classList.add('is-flash');
  row.querySelector('input[type="checkbox"]').focus({ preventScroll: true });
}

// Redraws everything that depends on the task list
function renderAll() {
  renderCalendar();
  renderTasks();
  renderReminder();
}

// Called every minute: refresh countdown text without rebuilding the list
function updateCountdowns() {
  const now = Date.now();
  let becameOverdue = false;
  document.querySelectorAll('.task').forEach((row) => {
    const task = findTask(row.dataset.id);
    if (!task) return;
    const countdown = row.querySelector('.task-countdown');
    const text = task.done ? 'Done' : formatCountdown(task.due, now);
    if (text === 'Overdue' && countdown.textContent !== 'Overdue') becameOverdue = true;
    countdown.textContent = text;
    countdown.classList.toggle('is-overdue', text === 'Overdue');
  });
  // A task just passed its deadline: move it into the Overdue group
  if (becameOverdue) renderTasks();
  updateNowLine();
  // After midnight, "today" in the calendar has moved
  const todayKey = toDateKey(new Date());
  if (todayKey !== lastRenderedDay) {
    lastRenderedDay = todayKey;
    renderCalendar();
  }
}

// Clicks inside the task list, handled in one place ("event delegation")
function handleTaskListClick(event) {
  const row = event.target.closest('.task');
  if (!row) return;
  const id = row.dataset.id;

  if (event.target.closest('.attach-btn')) openFilePicker(id);
  else if (event.target.closest('.delete-btn')) deleteTask(id);
  else if (event.target.closest('.chip-open')) openFile(event.target.closest('.chip').dataset.fileId);
  else if (event.target.closest('.chip-remove')) removeFileFromTask(id, event.target.closest('.chip').dataset.fileId);
}

function handleTaskListChange(event) {
  if (event.target.matches('.checkbox input')) toggleTask(event.target.closest('.task').dataset.id);
}

/* ---------- 7. File attachments (UI) ---------- */

// HTML for a chip of a saved file: "notes.pdf · 1.2 MB" plus an x button
function fileChipHtml(fileId) {
  const info = fileInfo[fileId];
  if (!info) {
    return `<li class="chip" data-file-id="${fileId}">
      <button type="button" class="chip-open" disabled>${ICONS.file}<span class="chip-name">File not found</span></button>
      <button type="button" class="chip-remove" aria-label="Remove missing file">${ICONS.close}</button>
    </li>`;
  }
  const name = escapeHtml(info.name);
  return `<li class="chip" data-file-id="${fileId}">
    <button type="button" class="chip-open" aria-label="Open ${name}, ${formatFileSize(info.size)}" title="${name}">
      ${ICONS.file}<span class="chip-name">${name}</span><span class="chip-size">· ${formatFileSize(info.size)}</span>
    </button>
    <button type="button" class="chip-remove" aria-label="Remove ${name}">${ICONS.close}</button>
  </li>`;
}

// Chips for files picked in the add form (not saved yet)
function renderPendingFiles() {
  $('#pending-files').innerHTML = pendingFiles.map((file, index) => {
    const name = escapeHtml(file.name);
    return `<li class="chip" data-index="${index}">
      <button type="button" class="chip-open" aria-label="Preview ${name}" title="${name}">${ICONS.file}<span class="chip-name">${name}</span><span class="chip-size">· ${formatFileSize(file.size)}</span></button>
      <button type="button" class="chip-remove" aria-label="Remove ${name}">${ICONS.close}</button>
    </li>`;
  }).join('');
}

function removePendingFile(event) {
  const opener = event.target.closest('.chip-open');
  if (opener) {
    const file = pendingFiles[Number(opener.closest('.chip').dataset.index)];
    if (file) openPreview(file, file.name, file.type, file.size, opener);
    return;
  }
  const button = event.target.closest('.chip-remove');
  if (!button) return;
  const index = Number(button.closest('.chip').dataset.index);
  const [removed] = pendingFiles.splice(index, 1);
  renderPendingFiles();
  showFormMessage(`Removed ${removed.name}.`);
  $('#form-attach').focus();
}

// Opens the file picker. taskId = null means "for the add-task form".
function openFilePicker(taskId) {
  attachTargetTaskId = taskId;
  const input = $('#file-input');
  input.value = ''; // so choosing the same file twice still fires "change"
  input.click();
}

function getExtension(fileName) {
  const dot = fileName.lastIndexOf('.');
  return dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
}

// Splits chosen files into ok ones and error messages
function validateFiles(fileList) {
  const accepted = [];
  const errors = [];
  for (const file of fileList) {
    if (!ALLOWED_EXTENSIONS.includes(getExtension(file.name))) {
      errors.push(`"${file.name}" is not a supported file type.`);
    } else if (file.size > MAX_FILE_SIZE) {
      errors.push(`"${file.name}" is too big (${formatFileSize(file.size)}). The limit is 10 MB.`);
    } else {
      accepted.push(file);
    }
  }
  return { accepted, errors };
}

// Runs after the user picks files in the hidden file input
async function handleFilesChosen(event) {
  const { accepted, errors } = validateFiles(event.target.files);
  const taskId = attachTargetTaskId;
  attachTargetTaskId = null;

  if (taskId === null) {
    // Add-task form: keep them until "+ Add Task" is pressed
    pendingFiles.push(...accepted);
    renderPendingFiles();
    showFormMessage(errors.join(' ') || (accepted.length ? `${accepted.length} file(s) ready to attach.` : ''), errors.length > 0);
    $('#form-attach').focus();
    return;
  }

  const task = findTask(taskId);
  if (!task) return;
  try {
    for (const file of accepted) task.fileIds.push(await saveFile(file));
  } catch (error) {
    errors.push('Sorry, a file could not be saved.');
  }
  saveTasks();
  renderTasks();
  // Errors for task rows are shown in the form message area too
  if (errors.length) showFormMessage(errors.join(' '), true);
  const attach = $(`#task-list [data-id="${taskId}"] .attach-btn`);
  if (attach) attach.focus();
}

async function removeFileFromTask(taskId, fileId) {
  const task = findTask(taskId);
  if (!task) return;
  task.fileIds = task.fileIds.filter((id) => id !== fileId);
  saveTasks();
  renderTasks();
  await deleteFile(fileId).catch(() => {});
  const attach = $(`#task-list [data-id="${taskId}"] .attach-btn`);
  if (attach) attach.focus();
}

// Opens a stored file in the in-page preview window
async function openFile(fileId) {
  const opener = document.activeElement;
  const record = await getFile(fileId).catch(() => null);
  if (!record) {
    showFormMessage('That file could not be found.', true);
    return;
  }
  openPreview(record.blob, record.name, record.type, record.size, opener);
}

/* ----- Preview window ----- */
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'];
const TEXT_EXT = ['txt', 'md', 'csv'];
let previewUrl = null;
let previewOpener = null;

function previewFallback(body, message) {
  body.innerHTML = `<div class="preview-empty">${ICONS.file.replace(/14/g, '40')}
    <p class="preview-empty-title">No preview for this file type</p>
    <p class="preview-empty-text">${message}</p></div>`;
}

async function openPreview(blob, name, type, size, opener) {
  closePreview(false);
  previewOpener = opener || null;
  const ext = getExtension(name);
  previewUrl = URL.createObjectURL(blob);
  const body = $('#preview-body');
  $('#preview-name').textContent = name;
  $('#preview-meta').textContent = `${ext.toUpperCase() || 'FILE'} · ${formatFileSize(size)}`;
  const download = $('#preview-download');
  download.href = previewUrl;
  download.download = name;
  body.innerHTML = '';

  if (IMAGE_EXT.includes(ext) || /^image\//.test(type)) {
    const img = document.createElement('img');
    img.className = 'preview-image';
    img.alt = name;
    img.src = previewUrl;
    img.onerror = () => previewFallback(body, 'Your browser cannot show this image. Use Download to open it.');
    body.appendChild(img);
  } else if (ext === 'pdf' || type === 'application/pdf') {
    const frame = document.createElement('iframe');
    frame.className = 'preview-frame';
    frame.title = name;
    frame.src = previewUrl;
    body.appendChild(frame);
  } else if (TEXT_EXT.includes(ext) || /^text\//.test(type)) {
    const text = await blob.text();
    if (ext === 'csv') {
      const rows = text.split(/\r?\n/).filter(Boolean).slice(0, 500).map((r) => r.split(','));
      body.innerHTML = `<div class="preview-scroll"><table class="preview-table">${rows.map((r, i) =>
        `<tr>${r.map((c) => `<${i ? 'td' : 'th'}>${escapeHtml(c)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table></div>`;
    } else {
      const pre = document.createElement('pre');
      pre.className = 'preview-text';
      pre.textContent = text;
      body.appendChild(pre);
    }
  } else {
    previewFallback(body, 'Word, PowerPoint and similar files can\'t be shown in the browser. Use Download to open it in its app.');
  }

  $('#preview').hidden = false;
  document.body.classList.add('has-preview');
  $('#preview-close').focus();
}

function closePreview(returnFocus = true) {
  if ($('#preview').hidden) return;
  $('#preview').hidden = true;
  $('#preview-body').innerHTML = '';
  document.body.classList.remove('has-preview');
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  if (returnFocus && previewOpener && document.contains(previewOpener)) previewOpener.focus();
  previewOpener = null;
}

/* ---------- 8. Reminders and notifications ---------- */

// The unfinished task whose deadline comes next (in the future)
function getNextUpcomingTask() {
  const now = Date.now();
  return tasks
    .filter((t) => !t.done && t.due > now)
    .sort((a, b) => a.due - b.due)[0] || null;
}

// Shows or hides the black reminder card
function renderReminder() {
  const card = $('#reminder');
  const next = getNextUpcomingTask();
  const show = settings.remindersEnabled && next && next.id !== dismissedReminderId;

  card.hidden = !show;
  document.body.classList.toggle('has-reminder', Boolean(show));
  if (!show) return;
  card.dataset.taskId = next.id;
  $('#reminder-text').textContent = `${next.name} due ${formatCountdown(next.due)}`;
}

function markReminderDone() {
  const id = $('#reminder').dataset.taskId;
  if (id) toggleTask(id);
}

function dismissReminder() {
  dismissedReminderId = $('#reminder').dataset.taskId || null;
  renderReminder();
}

/* ----- Browser notification permission (Chrome, Edge, Firefox, Safari, Opera...) ----- */

// Which browser is this? Used to show the right "how to unblock" steps.
function getBrowserName() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser/.test(ua)) return 'Samsung Internet';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return navigator.brave ? 'Brave' : 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'your browser';
}

const UNBLOCK_STEPS = {
  Chrome: 'Click the icon left of the web address (tune or lock) → Site settings → Notifications → Allow, then reload.',
  Edge: 'Click the lock left of the web address → Permissions for this site → Notifications → Allow, then reload.',
  Brave: 'Click the icon left of the web address → Site settings → Notifications → Allow, then reload.',
  Opera: 'Click the lock left of the web address → Site settings → Notifications → Allow, then reload.',
  Firefox: 'Click the lock left of the web address → next to Send notifications, click ✕ Blocked to clear it, then reload and allow.',
  Safari: 'Safari menu → Settings → Websites → Notifications → set this site to Allow. On iPhone, first add StudyFlow to your Home Screen.',
  'Samsung Internet': 'Menu → Settings → Sites and downloads → Notifications → allow this site.',
};

// 'granted' | 'denied' | 'default' | 'unsupported' | 'unavailable'
function getNotifyState() {
  if (!('Notification' in window)) return 'unsupported';
  if (!window.isSecureContext) return 'unavailable'; // needs https:// (or localhost)
  return Notification.permission;
}

function renderNotifyUI() {
  const state = getNotifyState();
  const browser = getBrowserName();
  const status = $('#notify-status');
  const help = $('#notify-help');
  const labels = {
    granted: 'Allowed', denied: 'Blocked', default: 'Not set', unsupported: 'Not supported', unavailable: 'Unavailable',
  };
  status.textContent = labels[state];
  status.dataset.state = state;

  const messages = {
    granted: `${browser} will alert you 1 day and 1 hour before each deadline.`,
    default: `Click Allow, then choose “Allow” in ${browser}’s pop-up.`,
    denied: `Notifications are blocked in ${browser}. ${UNBLOCK_STEPS[browser] || 'Open this site’s settings in your browser and allow notifications, then reload.'}`,
    unsupported: `${browser} can’t show notifications. The in-app reminder bar still works.`,
    unavailable: 'Browser notifications only work when StudyFlow is opened from a web address (https://), not from a file on your computer.',
  };
  help.textContent = messages[state];
  $('#notify-allow').hidden = state !== 'default';
  $('#notify-test').hidden = state !== 'granted';

  const banner = $('#notify-banner');
  banner.hidden = !(state === 'default' && !settings.notificationsAsked && settings.remindersEnabled);
}

// Must run from a click: browsers ignore permission requests that happen on their own
async function askNotificationPermission() {
  settings.notificationsAsked = true;
  saveSettings();
  if (getNotifyState() !== 'default') { renderNotifyUI(); return; }
  try {
    // Older Safari uses a callback instead of a promise
    await new Promise((resolve) => {
      const result = Notification.requestPermission(resolve);
      if (result && result.then) result.then(resolve, resolve);
    });
  } catch (error) { /* ignore */ }
  renderNotifyUI();
  if (Notification.permission === 'granted') {
    if (!settings.remindersEnabled) {
      settings.remindersEnabled = true;
      saveSettings();
      $('#reminders-toggle').checked = true;
    }
    sendNotification('StudyFlow notifications are on', 'You’ll get alerts 1 day and 1 hour before each deadline.', 'studyflow-welcome');
    showToast('Notifications are on.');
    checkReminders();
  } else if (Notification.permission === 'denied') {
    showToast('Notifications were blocked. Open Settings (⚙) to see how to allow them.', true);
  }
}

function sendTestNotification() {
  const next = getNextUpcomingTask();
  const body = next ? `Next up: ${next.name}, ${formatDue(next.due)}` : 'This is what your deadline alerts will look like.';
  sendNotification('StudyFlow test', body, 'studyflow-test');
  $('#settings-message').textContent = 'Test sent. If nothing appeared, check your system’s Do Not Disturb / Focus settings.';
}

// Re-check when the user changes the permission in the browser's site settings
function watchNotifyPermission() {
  renderNotifyUI();
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'notifications' }).then((status) => {
      status.onchange = () => { renderNotifyUI(); checkReminders(); };
    }).catch(() => {});
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderNotifyUI(); });
}

function sendNotification(title, body, tag) {
  if (getNotifyState() !== 'granted') return;
  try {
    const note = new Notification(title, { body, tag, requireInteraction: false });
    // Clicking the alert brings StudyFlow back to the front
    note.onclick = () => { window.focus(); note.close(); };
  } catch (error) {
    // Some mobile browsers only allow notifications from a service worker; ignore.
  }
}

// Runs every minute: sends the 1-day and 1-hour reminders, each only once
function checkReminders() {
  renderReminder();
  if (!settings.remindersEnabled) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const now = Date.now();
  let changed = false;
  tasks.filter((t) => !t.done && t.due > now).forEach((task) => {
    const timeLeft = task.due - now;
    // Find the closest rule that applies (e.g. with 30 min left, only "1 hour" fits)
    const applicable = REMINDER_RULES.filter((rule) => timeLeft <= rule.before);
    if (!applicable.length) return;
    const rule = applicable[applicable.length - 1];
    const key = `${task.id}:${rule.key}`;
    if (sentReminders[key]) return;

    sendNotification('StudyFlow reminder', `${task.name} ${rule.text} (${formatDue(task.due)})`, key);
    // Mark this rule, and any longer ones we skipped, as sent
    applicable.forEach((r) => { sentReminders[`${task.id}:${r.key}`] = true; });
    changed = true;
  });
  if (changed) saveSentReminders();
}

/* ---------- 9. Settings panel ---------- */

function openSettings() {
  $('#settings-panel').hidden = false;
  $('#settings-button').setAttribute('aria-expanded', 'true');
  $('#settings-message').textContent = '';
  renderNotifyUI();
  $('#reminders-toggle').focus();
}

function closeSettings(returnFocus = true) {
  if ($('#settings-panel').hidden) return;
  $('#settings-panel').hidden = true;
  $('#settings-button').setAttribute('aria-expanded', 'false');
  if (returnFocus) $('#settings-button').focus();
}

function toggleSettings() {
  if ($('#settings-panel').hidden) openSettings();
  else closeSettings();
}

function handleRemindersToggle(event) {
  settings.remindersEnabled = event.target.checked;
  saveSettings();
  // If they turn reminders on and never answered the browser prompt, ask now
  if (settings.remindersEnabled && getNotifyState() === 'default') askNotificationPermission();
  renderNotifyUI();
  checkReminders();
}

// Close the panel when clicking outside it or pressing Escape
function handleDocumentClick(event) {
  if (!event.target.closest('.settings-wrap')) closeSettings(false);
}

const VIEW_SHORTCUTS = { m: 'month', w: 'week', d: 'day' };

function handleDocumentKeydown(event) {
  // M / W / D / A switch the calendar view and T jumps to today,
  // except while typing in a field
  const typing = event.target.closest('input:not([type="checkbox"]), select, textarea, [contenteditable]');
  const key = event.key.toLowerCase();
  if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey && $('#preview').hidden && $('#task-dialog').hidden) {
    if (key === 'n') { event.preventDefault(); openTaskDialog(); return; }
    if (VIEW_SHORTCUTS[key]) { setCalendarView(VIEW_SHORTCUTS[key]); return; }
    if (key === 't') { goToToday(); return; }
  }
  if (event.key !== 'Escape') return;
  if (!$('#preview').hidden) closePreview();
  else if (!$('#task-dialog').hidden) closeTaskDialog();
  else closeSettings();
}

/* ---------- 10. Start-up ---------- */

function bindEvents() {
  $('#prev-period').addEventListener('click', () => changePeriod(-1));
  $('#next-period').addEventListener('click', () => changePeriod(1));
  $('#today-button').addEventListener('click', goToToday);
  $('#view-select').addEventListener('change', (e) => setCalendarView(e.target.value));
  $('#new-task-button').addEventListener('click', () => {
    openTaskDialog($('#new-task-button'));
  });
  const calendarBody = $('#calendar-body');
  calendarBody.addEventListener('click', handleCalendarClick);
  calendarBody.addEventListener('keydown', handleCalendarKeydown);
  calendarBody.addEventListener('dragstart', handleDragStart);
  calendarBody.addEventListener('dragover', handleDragOver);
  calendarBody.addEventListener('drop', handleDrop);
  calendarBody.addEventListener('dragend', handleDragEnd);
  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => setTaskFilter(button.dataset.filter));
  });

  $('#task-form').addEventListener('submit', addTask); // Enter in any field submits too
  $('#task-name').addEventListener('input', () => {
    $('#task-name').removeAttribute('aria-invalid');
    showFormMessage('');
  });
  $('#form-attach').addEventListener('click', () => openFilePicker(null));
  $('#task-cancel').addEventListener('click', () => closeTaskDialog());
  $('#task-dialog-close').addEventListener('click', () => closeTaskDialog());
  $('#task-dialog').addEventListener('mousedown', (e) => { if (e.target.id === 'task-dialog') closeTaskDialog(); });
  $('#task-dialog').addEventListener('keydown', (e) => trapFocus(e, $('#task-dialog .modal-window')));
  $('#task-date').addEventListener('change', (e) => {
    if (!e.target.value) return;
    selectDate(fromDateKey(e.target.value));
    $('#task-dialog-title').textContent = `New task · ${selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`;
  });
  $('#pending-files').addEventListener('click', removePendingFile);
  $('#file-input').addEventListener('change', handleFilesChosen);

  $('#task-list').addEventListener('click', handleTaskListClick);
  $('#task-list').addEventListener('change', handleTaskListChange);

  $('#reminder-done').addEventListener('click', markReminderDone);
  $('#reminder-dismiss').addEventListener('click', dismissReminder);

  $('#settings-button').addEventListener('click', toggleSettings);
  $('#reminders-toggle').addEventListener('change', handleRemindersToggle);
  $('#clear-completed').addEventListener('click', clearCompletedTasks);
  $('#notify-allow').addEventListener('click', askNotificationPermission);
  $('#notify-test').addEventListener('click', sendTestNotification);
  $('#banner-allow').addEventListener('click', askNotificationPermission);
  $('#banner-later').addEventListener('click', () => {
    settings.notificationsAsked = true;
    saveSettings();
    renderNotifyUI();
  });
  $('#preview-close').addEventListener('click', () => closePreview());
  $('#preview').addEventListener('click', (e) => { if (e.target.id === 'preview') closePreview(); });
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleDocumentKeydown);
}

async function init() {
  loadSettings();
  loadSentReminders();
  if (!loadTasks()) createStarterTasks(); // first visit only

  try {
    await loadFileInfo();
  } catch (error) {
    console.warn('IndexedDB is not available; attachments are disabled.', error);
  }

  $('#reminders-toggle').checked = settings.remindersEnabled;
  $('#task-date').value = toDateKey(selectedDate);
  bindEvents();
  renderAll();

  watchNotifyPermission();
  checkReminders();

  // Every minute: refresh countdowns and check reminders
  setInterval(() => {
    updateCountdowns();
    checkReminders();
  }, MINUTE);
}

init();
