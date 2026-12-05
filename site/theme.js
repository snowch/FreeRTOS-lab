'use strict';

// Shared page controls. Opening these settings never creates a runtime worker.
(() => {
  const byId = id => document.getElementById(id);
  const control = byId('theme-select');
  const theme = byId('theme-control');
  const runner = byId('runner-control');
  const dialog = byId('runner-dialog');
  const key = 'freertos-lab:theme:v1';
  const choices = ['system', 'light', 'dark'];
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let value = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (choices.includes(saved)) value = saved;
  } catch { /* Session preference only. */ }
  function apply(next) {
    value = next;
    document.documentElement.dataset.theme = next;
    control.value = next;
    const resolvedDark = next === 'dark' || (next === 'system' && dark.matches);
    theme.setAttribute('aria-label', 'Theme: switch to ' + (resolvedDark ? 'light' : 'dark') + ' mode');
    theme.dataset.resolved = resolvedDark ? 'dark' : 'light';
    theme.title = next === 'system' ? 'Theme follows system preference' : 'Theme: ' + next;
  }
  function save(next) {
    apply(next);
    try { localStorage.setItem(key, next); } catch { /* Session only. */ }
  }
  apply(value);
  control.addEventListener('change', () => { if (choices.includes(control.value)) save(control.value); });
  dark.addEventListener('change', () => apply(value));
  theme.addEventListener('click', () => save(value === 'dark' || (value === 'system' && dark.matches) ? 'light' : 'dark'));
  runner.addEventListener('click', () => dialog.showModal());
  byId('close-runner-dialog').addEventListener('click', () => dialog.close());
  // Modal close events are queued. Native dialog focus restoration may
  // already have happened, and the learner may have moved to another
  // control by the time this event arrives. Never steal that newer focus.
  dialog.addEventListener('close', () => {
    const active = document.activeElement;
    if (!dialog.open && (!active || active === document.body || dialog.contains(active))) runner.focus();
  });

  const states = {idle:'Not initialized',loading:'Loading source',busy:'Building / running',unavailable:'Unavailable'};
  window.LabShell = Object.freeze({
    setRunnerState(state, detail) {
      const label = states[state];
      if (!label) return;
      byId('runner-badge').dataset.state = state;
      byId('runner-label').textContent = label;
      byId('runner-state').textContent = label;
      byId('runner-detail').textContent = detail;
      runner.title = 'Code runner: ' + label;
    }
  });

  const progressKey = 'freertos-lab:completed:v1';
  const lessonRows = [...document.querySelectorAll('[data-course-lesson]')];
  const mark = byId('mark-complete');
  let completed = new Set();
  let available = true;
  try {
    const stored = JSON.parse(localStorage.getItem(progressKey) || '[]');
    if (Array.isArray(stored)) completed = new Set(stored.filter(id => typeof id === 'string'));
  } catch { available = false; }
  function showProgress() {
    for (const row of lessonRows) row.querySelector('.completion-mark').hidden = !completed.has(row.dataset.courseLesson);
    const count = new Set(lessonRows.filter(row => completed.has(row.dataset.courseLesson)).map(row => row.dataset.courseLesson)).size;
    const landing = byId('landing-progress');
    if (landing) landing.textContent = count + ' of ' + new Set(lessonRows.map(row => row.dataset.courseLesson)).size + ' lessons marked complete';
    const bar = byId('course-progress');
    if (bar) {
      bar.value = count;
      byId('course-progress-label').textContent = count + ' of ' + bar.max + ' published lessons complete';
      if (!available) bar.nextElementSibling.textContent = 'Storage unavailable; progress lasts only while this page is open.';
    }
    for (const group of document.querySelectorAll('[data-course-chapter]')) {
      const rows = [...group.querySelectorAll('[data-course-lesson]')];
      group.querySelector('[data-chapter-progress]').textContent = rows.filter(row => completed.has(row.dataset.courseLesson)).length + '/' + rows.length + ' complete';
    }
    if (mark) {
      const done = completed.has(mark.dataset.lessonId);
      mark.setAttribute('aria-pressed', String(done));
      mark.textContent = done ? 'Mark lesson incomplete' : 'Mark lesson complete';
      byId('completion-status').textContent = (done ? 'Lesson marked complete. ' : 'Lesson not marked complete. ') +
        (available ? 'You can change this at any time.' : 'Storage unavailable; progress lasts only while this page is open.');
    }
  }
  mark?.addEventListener('click', () => {
    if (completed.has(mark.dataset.lessonId)) completed.delete(mark.dataset.lessonId);
    else completed.add(mark.dataset.lessonId);
    if (available) {
      try { localStorage.setItem(progressKey, JSON.stringify([...completed])); } catch { available = false; }
    }
    showProgress();
  });
  showProgress();
  const contents = byId('course-contents');
  contents?.addEventListener('keydown', event => {
    if (event.key === 'Escape' && contents.open) {
      event.preventDefault();
      contents.open = false;
      contents.querySelector('summary').focus();
    }
  });
})();
