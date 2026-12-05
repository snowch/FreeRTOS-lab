'use strict';

// The preference is shared across pages, but storage failure never prevents
// using the course or switching the theme in this tab.
(() => {
  const control = document.getElementById('theme-select');
  const key = 'freertos-lab:theme:v1';
  const choices = ['system', 'light', 'dark'];
  let value = 'system';
  try {
    const stored = localStorage.getItem(key);
    if (choices.includes(stored)) value = stored;
  } catch { /* The system theme remains an available default. */ }
  function apply(next) {
    document.documentElement.dataset.theme = next;
    control.value = next;
  }
  apply(value);
  control.addEventListener('change', () => {
    if (!choices.includes(control.value)) return;
    apply(control.value);
    try { localStorage.setItem(key, control.value); } catch { /* Session only. */ }
  });
})();
