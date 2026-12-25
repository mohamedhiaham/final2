/* Drop-in bridge for The New Nurse: syncs local DB snapshot with /api/state */
(function () {
  'use strict';
  const API_BASE = window.TNN_API_BASE || '';
  let syncTimer = null;

  window.TNNBackend = {
    async pullState() {
      try {
        const res = await fetch(API_BASE + '/api/state', { cache: 'no-store' });
        if (!res.ok) return null;
        return await res.json();
      } catch (_) {
        return null;
      }
    },
    pushStateDebounced(dbSnapshot) {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        fetch(API_BASE + '/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(dbSnapshot)
        }).catch(() => {});
      }, 250);
    }
  };
})();
