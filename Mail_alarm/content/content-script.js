(async () => {
  if (window.__mailRingerLoaded) {
    return;
  }
  window.__mailRingerLoaded = true;

  const [{ MSG }, { getAdapterForUrl }] = await Promise.all([
    import(chrome.runtime.getURL('shared/constants.js')),
    import(chrome.runtime.getURL('adapters/registry.js'))
  ]);

  const MAX_KNOWN_KEYS = 3000;
  const BASELINE_SETTLE_MS = 1800;
  const MUTATION_DEBOUNCE_MS = 300;

  let adapter = getAdapterForUrl(window.location.href);
  let knownMessageKeys = new Set();
  let knownFolderCounts = new Map();
  let isBaselineReady = false;
  let rebaselinePending = true;
  let suppressUntil = Date.now() + BASELINE_SETTLE_MS;
  let debounceTimer = null;
  let settleTimer = null;
  let observer = null;
  let lastAccountReported = '';

  function trimKnownKeysIfNeeded() {
    if (knownMessageKeys.size <= MAX_KNOWN_KEYS) return;
    const excess = knownMessageKeys.size - MAX_KNOWN_KEYS;
    let removed = 0;
    for (const key of knownMessageKeys) {
      knownMessageKeys.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }

  function scheduleRebaseline(delayMs = BASELINE_SETTLE_MS) {
    rebaselinePending = true;
    suppressUntil = Math.max(suppressUntil, Date.now() + delayMs);
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      evaluateDom('rebaseline');
    }, delayMs + 50);
  }

  function reportAccountIfChanged() {
    if (!adapter) return;
    const { account } = adapter.getAccountInfo(document, window.location.href);
    if (account && account !== lastAccountReported) {
      lastAccountReported = account;
      chrome.runtime.sendMessage({
        type: MSG.ACCOUNT_INFO,
        serviceId: adapter.id,
        serviceName: adapter.name,
        account
      }).catch(() => {});
    }
  }

  function evaluateDom(trigger = 'mutation') {
    adapter = getAdapterForUrl(window.location.href);
    if (!adapter) return { status: 'no-adapter' };

    if (adapter.isLoggedOut(document, window.location.href)) {
      chrome.runtime.sendMessage({
        type: MSG.TAB_LOGGED_OUT,
        serviceName: adapter.name
      }).catch(() => {});
      return { status: 'logged-out' };
    }

    reportAccountIfChanged();
    const scanResult = adapter.scan(document);

    // During initial load, refresh, folder switch, pagination, or search,
    // record everything into baseline without triggering a ringtone.
    if (!isBaselineReady || rebaselinePending || Date.now() < suppressUntil) {
      for (const key of scanResult.allVisibleKeys) {
        knownMessageKeys.add(key);
      }
      trimKnownKeysIfNeeded();
      knownFolderCounts.clear();
      for (const [folder, count] of Object.entries(scanResult.folderCounts)) {
        knownFolderCounts.set(folder, count);
      }
      isBaselineReady = true;
      if (Date.now() >= suppressUntil) {
        rebaselinePending = false;
      }
      return { status: 'baselined', trigger };
    }

    const newUnread = [];
    for (const msg of scanResult.unreadMessages) {
      if (!knownMessageKeys.has(msg.key)) {
        newUnread.push(msg);
      }
    }

    const increasedFolders = [];
    for (const [folder, count] of Object.entries(scanResult.folderCounts)) {
      if (knownFolderCounts.has(folder)) {
        const prev = knownFolderCounts.get(folder);
        if (count > prev) {
          increasedFolders.push({ folder, delta: count - prev });
        }
      }
      knownFolderCounts.set(folder, count);
    }

    for (const key of scanResult.allVisibleKeys) {
      knownMessageKeys.add(key);
    }
    trimKnownKeysIfNeeded();

    if (newUnread.length > 0 || increasedFolders.length > 0) {
      const { account } = adapter.getAccountInfo(document, window.location.href);
      chrome.runtime.sendMessage({
        type: MSG.NEW_MAIL,
        serviceId: adapter.id,
        serviceName: adapter.name,
        account,
        newCount: Math.max(newUnread.length, 1),
        trigger
      }).catch(() => {});
      return { status: 'new-mail', newCount: newUnread.length, increasedFolders };
    }

    return { status: 'idle', trigger };
  }

  function startObserver() {
    if (observer) observer.disconnect();
    const root = adapter ? adapter.getObservedRoot(document) : document.body;
    if (!root) return;

    observer = new MutationObserver(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        evaluateDom('mutation');
      }, MUTATION_DEBOUNCE_MS);
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-label', 'data-legacy-last-message-id']
    });
  }

  // Folder switches, search, pagination, and opening/closing threads change the hash or history.
  window.addEventListener('hashchange', () => scheduleRebaseline(BASELINE_SETTLE_MS));
  window.addEventListener('popstate', () => scheduleRebaseline(BASELINE_SETTLE_MS));

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === MSG.PING) {
      sendResponse({ ok: true, loaded: true, serviceId: adapter?.id || null });
      return;
    }

    if (message.type === MSG.REBASELINE) {
      scheduleRebaseline(BASELINE_SETTLE_MS);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.SCAN_NOW) {
      const result = evaluateDom('title-signal');
      sendResponse({ ok: true, result });
      return;
    }
  });

  scheduleRebaseline(BASELINE_SETTLE_MS);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      startObserver();
      scheduleRebaseline(BASELINE_SETTLE_MS);
    });
  } else {
    startObserver();
  }
})();
