import { useState } from 'react';
import { getUserPrefix } from './userStore';

// Only UI preferences, never account data. Scoped to this account and browser tab.
export function useViewPreference(name, fallback, isValid) {
  const key = `${getUserPrefix()}view:${name}`;
  const [value, setValue] = useState(() => {
    try { const saved = JSON.parse(sessionStorage.getItem(key)); return isValid(saved) ? saved : fallback; } catch { return fallback; }
  });
  const update = next => {
    setValue(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Private mode / full storage: state still works. */ }
  };
  return [value, update];
}
