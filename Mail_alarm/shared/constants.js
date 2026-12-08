export const STORAGE_KEYS = {
  MONITORED_TABS: 'monitoredTabs',
  SETTINGS: 'settings'
};

export const TAB_STATUS = {
  MONITORING: 'monitoring',
  RINGING: 'ringing',
  SNOOZED: 'snoozed',
  ERROR: 'error'
};

export const MSG = {
  // Content script <-> Service worker
  PING: 'PING',
  SCAN_NOW: 'SCAN_NOW',
  REBASELINE: 'REBASELINE',
  NEW_MAIL: 'NEW_MAIL',
  TAB_LOGGED_OUT: 'TAB_LOGGED_OUT',
  ACCOUNT_INFO: 'ACCOUNT_INFO',

  // Popup <-> Service worker
  GET_STATE: 'GET_STATE',
  MONITOR_TAB: 'MONITOR_TAB',
  UNMONITOR_TAB: 'UNMONITOR_TAB',
  STOP_RINGTONE: 'STOP_RINGTONE',
  TEST_SOUND: 'TEST_SOUND',
  SET_VOLUME: 'SET_VOLUME',
  SET_THEME: 'SET_THEME',
  SET_ACCENT_COLOR: 'SET_ACCENT_COLOR',
  SET_RINGTONE_MODE: 'SET_RINGTONE_MODE',
  SET_AUTO_REFRESH: 'SET_AUTO_REFRESH',

  // Service worker <-> Offscreen
  OFFSCREEN_PLAY: 'OFFSCREEN_PLAY',
  OFFSCREEN_STOP: 'OFFSCREEN_STOP',
  OFFSCREEN_TEST: 'OFFSCREEN_TEST',
  OFFSCREEN_SET_VOLUME: 'OFFSCREEN_SET_VOLUME'
};

export const DEFAULT_SETTINGS = {
  volume: 0.9,
  maxRingMinutes: 5,
  theme: 'auto',
  accentColor: '',
  ringtoneMode: 'default',
  customRingtoneName: '',
  autoRefreshEnabled: true,
  autoRefreshMinutes: 5
};

export const ALARM_PREFIX = {
  MAX_RING: 'max-ring:',
  SNOOZE: 'snooze:'
};

export const AUTO_REFRESH_ALARM = 'auto-refresh-tabs';
