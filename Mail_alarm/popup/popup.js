import { MSG, STORAGE_KEYS, TAB_STATUS } from '../shared/constants.js';
import { getAdapterForUrl, getOriginPatternForUrl } from '../adapters/registry.js';
import { deleteCustomRingtone, saveCustomRingtone } from '../shared/db.js';

const ringingBanner = document.getElementById('ringingBanner');
const stopAllBtn = document.getElementById('stopAllBtn');
const testSoundBtn = document.getElementById('testSoundBtn');
const testSoundLabel = document.getElementById('testSoundLabel');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const currentTabContent = document.getElementById('currentTabContent');
const monitoredList = document.getElementById('monitoredList');
const monitoredCount = document.getElementById('monitoredCount');
const emptyState = document.getElementById('emptyState');
const volumeSlider = document.getElementById('volumeSlider');
const volumeValue = document.getElementById('volumeValue');
const ringtoneName = document.getElementById('ringtoneName');
const ringtoneFileInput = document.getElementById('ringtoneFileInput');
const uploadRingtoneBtn = document.getElementById('uploadRingtoneBtn');
const useDefaultRingtoneBtn = document.getElementById('useDefaultRingtoneBtn');
const autoRefreshSwitch = document.getElementById('autoRefreshSwitch');
const colorSwatches = document.getElementById('colorSwatches');
const customColorInput = document.getElementById('customColorInput');
const errorToast = document.getElementById('errorToast');

let activeTab = null;
let currentSettings = { volume: 0.9, theme: 'auto', accentColor: '', autoRefreshEnabled: true };

function showError(message) {
  errorToast.textContent = message;
  errorToast.classList.remove('hidden');
  setTimeout(() => {
    errorToast.classList.add('hidden');
  }, 4500);
}

function applyTheme(theme) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16)
  };
}

function applyAccentColor(hex) {
  const root = document.documentElement;
  const dots = colorSwatches.querySelectorAll('.color-dot');
  const customWrap = customColorInput.closest('.color-picker-wrap');

  if (!hex) {
    root.style.removeProperty('--primary');
    root.style.removeProperty('--primary-hover');
    root.style.removeProperty('--bg-glow-1');
    root.style.removeProperty('--bg-glow-2');
    dots.forEach((d) => d.classList.toggle('is-active', d.dataset.color === ''));
    customWrap?.classList.remove('is-active');
    return;
  }

  const rgb = hexToRgb(hex);
  if (!rgb) return;
  root.style.setProperty('--primary', hex);
  root.style.setProperty('--primary-hover', hex);
  root.style.setProperty('--bg-glow-1', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.30)`);
  root.style.setProperty('--bg-glow-2', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.22)`);

  let matchedPreset = false;
  dots.forEach((d) => {
    const match = (d.dataset.color || '').toLowerCase() === hex.toLowerCase();
    d.classList.toggle('is-active', match);
    if (match) matchedPreset = true;
  });
  customWrap?.classList.toggle('is-active', !matchedPreset);
  customColorInput.value = hex;
}

function updateVolumeVisual(volPct) {
  volumeSlider.value = String(volPct);
  volumeSlider.style.setProperty('--val', `${volPct}%`);
  volumeValue.textContent = `${volPct}%`;
}

function updateAutoRefreshVisual(enabled) {
  autoRefreshSwitch.setAttribute('aria-checked', String(enabled));
  autoRefreshSwitch.classList.toggle('is-on', enabled);
}

async function sendBgMessage(payload) {
  const response = await chrome.runtime.sendMessage(payload);
  if (response && !response.ok) {
    throw new Error(response.error || 'Action failed');
  }
  return response;
}

async function handleMonitorCurrentTab() {
  if (!activeTab || !activeTab.id || !activeTab.url) return;
  const originPattern = getOriginPatternForUrl(activeTab.url);
  if (!originPattern) {
    showError('Unsupported URL for monitoring.');
    return;
  }

  try {
    const granted = await chrome.permissions.request({
      origins: [originPattern]
    });
    if (!granted) {
      showError('Site permission is required to monitor this mail tab.');
      return;
    }

    await sendBgMessage({ type: MSG.MONITOR_TAB, tabId: activeTab.id });
    await refreshUi();
  } catch (err) {
    showError(err.message || 'Failed to monitor tab.');
  }
}

async function handleUnmonitorTab(tabId) {
  try {
    await sendBgMessage({ type: MSG.UNMONITOR_TAB, tabId });
    await refreshUi();
  } catch (err) {
    showError(err.message || 'Failed to remove tab.');
  }
}

async function handleStopRingtone(tabId = null) {
  try {
    await sendBgMessage({ type: MSG.STOP_RINGTONE, tabId });
    await refreshUi();
  } catch (err) {
    showError(err.message || 'Failed to stop ringtone.');
  }
}

function renderCurrentTab(monitoredTabs) {
  currentTabContent.innerHTML = '';

  if (!activeTab) {
    currentTabContent.innerHTML = '<p class="muted">No active tab found.</p>';
    return;
  }

  const adapter = getAdapterForUrl(activeTab.url);
  const existing = monitoredTabs[String(activeTab.id)];

  const meta = document.createElement('div');
  meta.className = 'tab-meta';

  const title = document.createElement('p');
  title.className = 'tab-title';
  title.textContent = adapter ? adapter.name : 'Unsupported site';

  const sub = document.createElement('p');
  sub.className = 'tab-sub';
  sub.textContent = adapter
    ? (existing?.account || activeTab.title || activeTab.url)
    : 'Open Gmail (mail.google.com) to monitor';

  meta.append(title, sub);
  currentTabContent.appendChild(meta);

  if (existing) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-destructive btn-pill';
    btn.textContent = 'Remove';
    btn.addEventListener('click', () => handleUnmonitorTab(activeTab.id));
    currentTabContent.appendChild(btn);
  } else {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-pill';
    btn.textContent = 'Monitor this tab';
    btn.disabled = !adapter;
    btn.addEventListener('click', handleMonitorCurrentTab);
    currentTabContent.appendChild(btn);
  }
}

function renderMonitoredList(monitoredTabs) {
  const entries = Object.values(monitoredTabs).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  monitoredCount.textContent = String(entries.length);
  monitoredList.innerHTML = '';

  const anyRinging = entries.some((item) => item.status === TAB_STATUS.RINGING);
  ringingBanner.classList.toggle('hidden', !anyRinging);

  if (entries.length === 0) {
    emptyState.classList.remove('hidden');
    return;
  }
  emptyState.classList.add('hidden');

  for (const item of entries) {
    const li = document.createElement('li');
    li.className = 'monitored-item';

    const info = document.createElement('div');
    info.className = 'monitored-info';

    const top = document.createElement('div');
    top.className = 'monitored-top';

    const serviceSpan = document.createElement('span');
    serviceSpan.className = 'service-name';
    serviceSpan.textContent = item.serviceName || 'Webmail';

    const pill = document.createElement('span');
    pill.className = `status-pill status-${item.status || TAB_STATUS.MONITORING}`;
    pill.setAttribute('role', 'status');
    pill.textContent = item.status || TAB_STATUS.MONITORING;

    top.append(serviceSpan, pill);

    const accountDiv = document.createElement('p');
    accountDiv.className = 'account-name';
    accountDiv.textContent = item.account || `Tab #${item.tabId}`;

    info.append(top, accountDiv);

    if (item.status === TAB_STATUS.ERROR && item.errorReason) {
      const errDiv = document.createElement('p');
      errDiv.className = 'error-reason';
      errDiv.textContent = item.errorReason;
      info.appendChild(errDiv);
    }

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    if (item.status === TAB_STATUS.RINGING) {
      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'btn btn-danger-solid btn-pill';
      stopBtn.textContent = 'Stop';
      stopBtn.addEventListener('click', () => handleStopRingtone(item.tabId));
      actions.appendChild(stopBtn);
    }

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-destructive btn-pill';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => handleUnmonitorTab(item.tabId));
    actions.appendChild(removeBtn);

    li.append(info, actions);
    monitoredList.appendChild(li);
  }
}

async function refreshUi() {
  try {
    const [tabs, state] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      sendBgMessage({ type: MSG.GET_STATE })
    ]);
    activeTab = tabs[0] || null;
    currentSettings = state.settings || currentSettings;

    applyTheme(currentSettings.theme);
    applyAccentColor(currentSettings.accentColor || '');
    updateVolumeVisual(Math.round((currentSettings.volume ?? 0.9) * 100));

    const isCustomTone = currentSettings.ringtoneMode === 'custom' && currentSettings.customRingtoneName;
    ringtoneName.textContent = isCustomTone
      ? `Custom: ${currentSettings.customRingtoneName}`
      : 'Default (Built-in Phone Ring)';
    useDefaultRingtoneBtn.classList.toggle('hidden', !isCustomTone);
    updateAutoRefreshVisual(currentSettings.autoRefreshEnabled !== false);

    renderCurrentTab(state.monitoredTabs || {});
    renderMonitoredList(state.monitoredTabs || {});
  } catch (err) {
    showError(err.message || 'Failed to load extension state.');
  }
}

stopAllBtn.addEventListener('click', () => handleStopRingtone(null));

testSoundBtn.addEventListener('click', async () => {
  try {
    testSoundLabel.textContent = 'Ringing…';
    await sendBgMessage({ type: MSG.TEST_SOUND });
    setTimeout(() => {
      testSoundLabel.textContent = 'Test sound';
    }, 1100);
  } catch (err) {
    testSoundLabel.textContent = 'Test sound';
    showError(err.message || 'Failed to play test sound.');
  }
});

themeToggleBtn.addEventListener('click', async () => {
  const isDark =
    currentSettings.theme === 'dark' ||
    (currentSettings.theme === 'auto' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  const nextTheme = isDark ? 'light' : 'dark';
  try {
    const res = await sendBgMessage({ type: MSG.SET_THEME, theme: nextTheme });
    currentSettings = res.settings;
    applyTheme(nextTheme);
  } catch (err) {
    showError(err.message || 'Failed to update theme.');
  }
});

volumeSlider.addEventListener('input', () => {
  updateVolumeVisual(Number(volumeSlider.value));
});

volumeSlider.addEventListener('change', async () => {
  const volume = Number(volumeSlider.value) / 100;
  try {
    await sendBgMessage({ type: MSG.SET_VOLUME, volume });
  } catch (err) {
    showError(err.message || 'Failed to save volume.');
  }
});

uploadRingtoneBtn.addEventListener('click', () => {
  ringtoneFileInput.value = '';
  ringtoneFileInput.click();
});

ringtoneFileInput.addEventListener('change', async () => {
  const file = ringtoneFileInput.files?.[0];
  if (!file) return;
  try {
    const saved = await saveCustomRingtone(file);
    await sendBgMessage({
      type: MSG.SET_RINGTONE_MODE,
      ringtoneMode: 'custom',
      customRingtoneName: saved.name
    });
    await refreshUi();
  } catch (err) {
    showError(err.message || 'Failed to save custom ringtone.');
  }
});

useDefaultRingtoneBtn.addEventListener('click', async () => {
  try {
    await deleteCustomRingtone();
    await sendBgMessage({
      type: MSG.SET_RINGTONE_MODE,
      ringtoneMode: 'default',
      customRingtoneName: ''
    });
    await refreshUi();
  } catch (err) {
    showError(err.message || 'Failed to switch to default ringtone.');
  }
});

autoRefreshSwitch.addEventListener('click', async () => {
  const next = autoRefreshSwitch.getAttribute('aria-checked') !== 'true';
  updateAutoRefreshVisual(next);
  try {
    await sendBgMessage({
      type: MSG.SET_AUTO_REFRESH,
      autoRefreshEnabled: next
    });
  } catch (err) {
    updateAutoRefreshVisual(!next);
    showError(err.message || 'Failed to update auto-refresh.');
  }
});

colorSwatches.addEventListener('click', async (event) => {
  const btn = event.target.closest('.color-dot');
  if (!btn) return;
  const color = btn.dataset.color || '';
  applyAccentColor(color);
  try {
    const res = await sendBgMessage({ type: MSG.SET_ACCENT_COLOR, accentColor: color });
    currentSettings = res.settings;
  } catch (err) {
    showError(err.message || 'Failed to save UI color.');
  }
});

customColorInput.addEventListener('input', () => {
  applyAccentColor(customColorInput.value);
});

customColorInput.addEventListener('change', async () => {
  const color = customColorInput.value;
  try {
    const res = await sendBgMessage({ type: MSG.SET_ACCENT_COLOR, accentColor: color });
    currentSettings = res.settings;
  } catch (err) {
    showError(err.message || 'Failed to save custom UI color.');
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes[STORAGE_KEYS.MONITORED_TABS] || changes[STORAGE_KEYS.SETTINGS]) {
    refreshUi();
  }
});

refreshUi();
