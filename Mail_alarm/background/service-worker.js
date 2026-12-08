import {
  ALARM_PREFIX,
  AUTO_REFRESH_ALARM,
  DEFAULT_SETTINGS,
  MSG,
  STORAGE_KEYS,
  TAB_STATUS
} from '../shared/constants.js';
import { getAdapterForUrl } from '../adapters/registry.js';

const NOTIFICATION_PREFIX = 'mail-ringer:';
const ERROR_NOTIFICATION_PREFIX = 'mail-ringer-err:';

let offscreenCreating = null;

async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) };
}

async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

async function getMonitoredTabs() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.MONITORED_TABS);
  return data[STORAGE_KEYS.MONITORED_TABS] || {};
}

async function saveMonitoredTabs(tabsMap) {
  await chrome.storage.local.set({ [STORAGE_KEYS.MONITORED_TABS]: tabsMap });
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen/offscreen.html');
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl]
  });
  if (existingContexts.length > 0) {
    return;
  }
  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }
  offscreenCreating = chrome.offscreen.createDocument({
    url: 'offscreen/offscreen.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Play a looping ringtone when a new email arrives in a monitored tab.'
  });
  try {
    await offscreenCreating;
  } finally {
    offscreenCreating = null;
  }
}

async function sendOffscreenMessage(message) {
  await ensureOffscreenDocument();
  return chrome.runtime.sendMessage(message);
}

async function injectContentScript(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/content-script.js']
    });
    return true;
  } catch (err) {
    console.warn('[Mail Ringer] Failed to inject content script into tab', tabId, err);
    return false;
  }
}

async function setTabAutoDiscardable(tabId, value) {
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: value });
  } catch (err) {
    console.warn('[Mail Ringer] Failed to set autoDiscardable on tab', tabId, err);
  }
}

async function notifyError(tabId, title, message) {
  try {
    await chrome.notifications.create(`${ERROR_NOTIFICATION_PREFIX}${tabId}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('assets/icons/icon128.png'),
      title,
      message,
      priority: 1
    });
  } catch (err) {
    console.warn('[Mail Ringer] Error notification failed', err);
  }
}

async function markTabError(tabId, reason, notifyTitle = 'Monitored tab issue') {
  const tabs = await getMonitoredTabs();
  const key = String(tabId);
  const entry = tabs[key];
  if (!entry) return;

  const wasRinging = entry.status === TAB_STATUS.RINGING;
  entry.status = TAB_STATUS.ERROR;
  entry.errorReason = reason;
  await saveMonitoredTabs(tabs);

  if (wasRinging) {
    await stopRingingIfNoneActive(tabs);
  }
  await chrome.alarms.clear(`${ALARM_PREFIX.MAX_RING}${tabId}`);
  await chrome.notifications.clear(`${NOTIFICATION_PREFIX}${tabId}`);
  await notifyError(tabId, notifyTitle, `${entry.serviceName} (${entry.account}): ${reason}`);
}

async function stopRingingIfNoneActive(tabsMap = null) {
  const tabs = tabsMap || (await getMonitoredTabs());
  const anyRinging = Object.values(tabs).some((t) => t.status === TAB_STATUS.RINGING);
  if (!anyRinging) {
    try {
      const offscreenUrl = chrome.runtime.getURL('offscreen/offscreen.html');
      const existing = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenUrl]
      });
      if (existing.length > 0) {
        await chrome.runtime.sendMessage({ type: MSG.OFFSCREEN_STOP });
      }
    } catch {
      // Offscreen not active
    }
  }
}

async function startRingingForTab(tabId, info = {}) {
  const tabs = await getMonitoredTabs();
  const key = String(tabId);
  const entry = tabs[key];
  if (!entry) return;

  if (entry.status === TAB_STATUS.SNOOZED || entry.status === TAB_STATUS.ERROR) {
    return;
  }

  if (info.account) {
    entry.account = info.account;
  }
  entry.status = TAB_STATUS.RINGING;
  entry.errorReason = null;
  await saveMonitoredTabs(tabs);

  const settings = await getSettings();
  await sendOffscreenMessage({
    type: MSG.OFFSCREEN_PLAY,
    volume: settings.volume,
    ringtoneMode: settings.ringtoneMode
  });

  await chrome.alarms.create(`${ALARM_PREFIX.MAX_RING}${tabId}`, {
    delayInMinutes: Math.max(1, Number(settings.maxRingMinutes || 5))
  });

  await chrome.notifications.create(`${NOTIFICATION_PREFIX}${tabId}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('assets/icons/icon128.png'),
    title: `New mail in ${entry.serviceName}`,
    message: entry.account || 'Monitored account',
    buttons: [{ title: 'Open' }, { title: 'Stop' }],
    priority: 2,
    requireInteraction: true
  });
}

async function stopRinging(tabId = null) {
  const tabs = await getMonitoredTabs();
  let changed = false;

  if (tabId !== null) {
    const entry = tabs[String(tabId)];
    if (entry && entry.status === TAB_STATUS.RINGING) {
      entry.status = TAB_STATUS.MONITORING;
      changed = true;
    }
    await chrome.alarms.clear(`${ALARM_PREFIX.MAX_RING}${tabId}`);
    await chrome.notifications.clear(`${NOTIFICATION_PREFIX}${tabId}`);
  } else {
    for (const [key, entry] of Object.entries(tabs)) {
      if (entry.status === TAB_STATUS.RINGING) {
        entry.status = TAB_STATUS.MONITORING;
        changed = true;
      }
      await chrome.alarms.clear(`${ALARM_PREFIX.MAX_RING}${key}`);
      await chrome.notifications.clear(`${NOTIFICATION_PREFIX}${key}`);
    }
  }

  if (changed) {
    await saveMonitoredTabs(tabs);
  }
  await stopRingingIfNoneActive(tabs);
}

async function focusTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
  } catch (err) {
    console.warn('[Mail Ringer] Could not focus tab', tabId, err);
  }
}

async function monitorTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const adapter = getAdapterForUrl(tab.url);
  if (!adapter) {
    throw new Error('This page is not a supported webmail service in Phase 1 (Gmail).');
  }

  await setTabAutoDiscardable(tabId, false);
  const injected = await injectContentScript(tabId);
  if (!injected) {
    throw new Error('Could not access this tab. Make sure site permission was granted.');
  }

  const tabs = await getMonitoredTabs();
  const { account } = { account: tab.title || adapter.name };
  tabs[String(tabId)] = {
    tabId,
    serviceId: adapter.id,
    serviceName: adapter.name,
    account,
    url: tab.url,
    status: TAB_STATUS.MONITORING,
    errorReason: null,
    lastTitleCount: adapter.parseTitleUnreadCount(tab.title),
    addedAt: Date.now()
  };
  await saveMonitoredTabs(tabs);

  // Ask content script to rebaseline & send exact account email
  chrome.tabs.sendMessage(tabId, { type: MSG.REBASELINE }).catch(() => {});
  await syncAutoRefreshAlarm();
  return tabs[String(tabId)];
}

async function unmonitorTab(tabId) {
  await stopRinging(tabId);
  const tabs = await getMonitoredTabs();
  delete tabs[String(tabId)];
  await saveMonitoredTabs(tabs);
  await setTabAutoDiscardable(tabId, true);
  await syncAutoRefreshAlarm();
}

async function syncAutoRefreshAlarm() {
  const [settings, tabs] = await Promise.all([getSettings(), getMonitoredTabs()]);
  const hasMonitored = Object.values(tabs).some((t) => t.status !== TAB_STATUS.ERROR);
  if (settings.autoRefreshEnabled && hasMonitored) {
    const existing = await chrome.alarms.get(AUTO_REFRESH_ALARM);
    const period = Math.max(1, Number(settings.autoRefreshMinutes || 5));
    if (!existing || existing.periodInMinutes !== period) {
      await chrome.alarms.create(AUTO_REFRESH_ALARM, { periodInMinutes: period });
    }
  } else {
    await chrome.alarms.clear(AUTO_REFRESH_ALARM);
  }
}

async function runAutoRefresh() {
  const settings = await getSettings();
  if (!settings.autoRefreshEnabled) return;
  const tabs = await getMonitoredTabs();
  for (const [key, entry] of Object.entries(tabs)) {
    if (entry.status !== TAB_STATUS.MONITORING) continue;
    const tabId = Number.parseInt(key, 10);
    if (Number.isNaN(tabId)) continue;
    try {
      await chrome.tabs.reload(tabId);
    } catch {
      // Tab may have been closed; onRemoved handles error marking
    }
  }
}

async function recoverMonitoredTabs() {
  const tabs = await getMonitoredTabs();
  let changed = false;

  for (const [key, entry] of Object.entries(tabs)) {
    const tabId = Number.parseInt(key, 10);
    try {
      const tab = await chrome.tabs.get(tabId);
      const adapter = getAdapterForUrl(tab.url);
      if (!adapter) {
        entry.status = TAB_STATUS.ERROR;
        entry.errorReason = 'Navigated away from webmail';
        changed = true;
        continue;
      }

      if (entry.status === TAB_STATUS.RINGING) {
        entry.status = TAB_STATUS.MONITORING;
        changed = true;
      }
      entry.url = tab.url;
      entry.lastTitleCount = adapter.parseTitleUnreadCount(tab.title);
      changed = true;

      await setTabAutoDiscardable(tabId, false);
      await injectContentScript(tabId);
    } catch {
      entry.status = TAB_STATUS.ERROR;
      entry.errorReason = 'Tab no longer exists after restart';
      changed = true;
    }
  }

  if (changed) {
    await saveMonitoredTabs(tabs);
  }
  await syncAutoRefreshAlarm();
}

chrome.runtime.onInstalled.addListener(() => {
  recoverMonitoredTabs();
});

chrome.runtime.onStartup.addListener(() => {
  recoverMonitoredTabs();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  markTabError(tabId, 'Tab was closed', 'Monitored tab closed');
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const tabs = await getMonitoredTabs();
  const entry = tabs[String(tabId)];
  if (!entry) return;

  if (changeInfo.url) {
    if (/accounts\.google\.com|ServiceLogin|signin/i.test(changeInfo.url)) {
      await markTabError(tabId, 'Logged out — please sign in again', 'Mail account logged out');
      return;
    }
    const adapter = getAdapterForUrl(changeInfo.url);
    if (!adapter) {
      await markTabError(tabId, 'Navigated away from mail', 'Monitored tab navigated away');
      return;
    }
    entry.url = changeInfo.url;
    if (entry.status === TAB_STATUS.ERROR) {
      entry.status = TAB_STATUS.MONITORING;
      entry.errorReason = null;
    }
    await saveMonitoredTabs(tabs);
  }

  if (changeInfo.status === 'complete') {
    const adapter = getAdapterForUrl(tab.url);
    if (adapter) {
      entry.lastTitleCount = adapter.parseTitleUnreadCount(tab.title);
      await saveMonitoredTabs(tabs);
      await setTabAutoDiscardable(tabId, false);
      await injectContentScript(tabId);
    }
    return;
  }

  if (changeInfo.title && entry.status === TAB_STATUS.MONITORING) {
    const adapter = getAdapterForUrl(tab.url);
    if (!adapter) return;
    const newCount = adapter.parseTitleUnreadCount(changeInfo.title);
    const prevCount = entry.lastTitleCount;
    entry.lastTitleCount = newCount;
    await saveMonitoredTabs(tabs);

    // Combine signal: if title unread count increased, wake/ask content script to verify immediately
    if (prevCount !== null && newCount !== null && newCount > prevCount) {
      chrome.tabs.sendMessage(tabId, { type: MSG.SCAN_NOW }).catch(async () => {
        // Content script may have been unloaded; re-inject
        await injectContentScript(tabId);
      });
    }
  }
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
  const tabId = Number.parseInt(notificationId.slice(NOTIFICATION_PREFIX.length), 10);
  if (Number.isNaN(tabId)) return;

  if (buttonIndex === 0) {
    await stopRinging(tabId);
    await focusTab(tabId);
  } else if (buttonIndex === 1) {
    await stopRinging(tabId);
  }
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
  const tabId = Number.parseInt(notificationId.slice(NOTIFICATION_PREFIX.length), 10);
  if (Number.isNaN(tabId)) return;

  await stopRinging(tabId);
  await focusTab(tabId);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === AUTO_REFRESH_ALARM) {
    await runAutoRefresh();
    return;
  }
  if (alarm.name.startsWith(ALARM_PREFIX.MAX_RING)) {
    const tabId = Number.parseInt(alarm.name.slice(ALARM_PREFIX.MAX_RING.length), 10);
    if (!Number.isNaN(tabId)) {
      await stopRinging(tabId);
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  (async () => {
    switch (message.type) {
      case MSG.GET_STATE: {
        const [tabs, settings] = await Promise.all([getMonitoredTabs(), getSettings()]);
        sendResponse({ ok: true, monitoredTabs: tabs, settings });
        break;
      }
      case MSG.MONITOR_TAB: {
        const entry = await monitorTab(message.tabId);
        sendResponse({ ok: true, entry });
        break;
      }
      case MSG.UNMONITOR_TAB: {
        await unmonitorTab(message.tabId);
        sendResponse({ ok: true });
        break;
      }
      case MSG.STOP_RINGTONE: {
        await stopRinging(message.tabId ?? null);
        sendResponse({ ok: true });
        break;
      }
      case MSG.TEST_SOUND: {
        const settings = await getSettings();
        await sendOffscreenMessage({
          type: MSG.OFFSCREEN_TEST,
          volume: settings.volume,
          ringtoneMode: settings.ringtoneMode
        });
        sendResponse({ ok: true });
        break;
      }
      case MSG.SET_RINGTONE_MODE: {
        const ringtoneMode = message.ringtoneMode === 'custom' ? 'custom' : 'default';
        const customRingtoneName =
          ringtoneMode === 'custom' ? (message.customRingtoneName || 'Custom ringtone') : '';
        const settings = await saveSettings({ ringtoneMode, customRingtoneName });
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.SET_AUTO_REFRESH: {
        const autoRefreshEnabled = Boolean(message.autoRefreshEnabled);
        const settings = await saveSettings({ autoRefreshEnabled });
        await syncAutoRefreshAlarm();
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.SET_VOLUME: {
        const volume = Math.max(0, Math.min(1, Number(message.volume ?? 0.9)));
        const settings = await saveSettings({ volume });
        try {
          await sendOffscreenMessage({ type: MSG.OFFSCREEN_SET_VOLUME, volume });
        } catch {
          // Offscreen may not be open yet
        }
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.SET_THEME: {
        const settings = await saveSettings({ theme: message.theme || 'auto' });
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.SET_ACCENT_COLOR: {
        const accentColor = typeof message.accentColor === 'string' ? message.accentColor : '';
        const settings = await saveSettings({ accentColor });
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.ACCOUNT_INFO: {
        const tabId = sender.tab?.id;
        if (!tabId) break;
        const tabs = await getMonitoredTabs();
        const entry = tabs[String(tabId)];
        if (entry && message.account && entry.account !== message.account) {
          entry.account = message.account;
          await saveMonitoredTabs(tabs);
        }
        sendResponse({ ok: true });
        break;
      }
      case MSG.NEW_MAIL: {
        const tabId = sender.tab?.id;
        if (!tabId) break;
        await startRingingForTab(tabId, { account: message.account });
        sendResponse({ ok: true });
        break;
      }
      case MSG.TAB_LOGGED_OUT: {
        const tabId = sender.tab?.id;
        if (!tabId) break;
        await markTabError(tabId, 'Logged out — please sign in again', 'Mail account logged out');
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false, error: 'Unknown message type' });
        break;
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  });

  return true;
});
