// Products opened in this browser, newest first. Only ids are kept; names and prices always come from the API.
import { store } from './core.js';

const KEY = 'vortex.recent', MAX = 6;

export function recentIds() {
  try {
    const ids = JSON.parse(store.get(KEY));
    return Array.isArray(ids) ? ids.filter(Number.isInteger).slice(0, MAX) : [];
  } catch { return []; }
}
export function rememberProduct(id) {
  store.set(KEY, JSON.stringify([id, ...recentIds().filter(x => x !== id)].slice(0, MAX)));
}
