import sharedState from '../shared-state.js';

// Live, startup and submitted searches all write to the same table.
let generation = 0;

export function invalidateSearch() {
  clearSearchTimeout();
  return ++generation;
}

export function isCurrentSearch(id) {
  return id === generation;
}

export function clearSearchTimeout() {
  const timeout = sharedState.get('searchTimeout');
  if (timeout) clearTimeout(timeout);
  sharedState.set('searchTimeout', null);
}

export function scheduleSearch(callback, delay = 300) {
  invalidateSearch();
  const timeout = setTimeout(() => {
    sharedState.set('searchTimeout', null);
    callback();
  }, delay);
  sharedState.set('searchTimeout', timeout);
  return timeout;
}
