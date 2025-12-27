// FILE: storage.js
// Simple local persistence using localStorage.
// Later we can swap this for IndexedDB if we need more scale.

const KEY = "accountability_v1";

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveState(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function makeId() {
  // Good-enough local id
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}
