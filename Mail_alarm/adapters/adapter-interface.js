/**
 * Shared interface and utilities for all webmail service adapters.
 */

export function normalizeText(value) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

export function extractEmailFromString(text) {
  if (!text) return '';
  const match = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].toLowerCase() : '';
}

export function simpleHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Extracts an unread count from common webmail title formats:
 * e.g. "Inbox (3) - user@gmail.com - Gmail", "(4) Mail", "Inbox - 2 unread"
 */
export function parseCountFromTitle(title) {
  if (!title) return null;
  const parenMatch = title.match(/\((\d{1,5})\)/);
  if (parenMatch) {
    return Number.parseInt(parenMatch[1], 10);
  }
  const unreadMatch = title.match(/\b(\d{1,5})\s+unread\b/i);
  if (unreadMatch) {
    return Number.parseInt(unreadMatch[1], 10);
  }
  return null;
}

export class BaseAdapter {
  constructor({ id, name, originPatterns }) {
    this.id = id;
    this.name = name;
    this.originPatterns = originPatterns;
  }

  /** @param {string} url */
  matchesUrl(url) {
    return false;
  }

  /** @param {Document} doc @param {string} url */
  isLoggedOut(doc, url) {
    return false;
  }

  /** @param {Document} doc @param {string} url */
  getAccountInfo(doc, url) {
    return { account: '' };
  }

  /** @param {string} title */
  parseTitleUnreadCount(title) {
    return parseCountFromTitle(title);
  }

  /** @param {Document} doc */
  getObservedRoot(doc) {
    return doc.body || doc.documentElement;
  }

  /**
   * Scans the current DOM for unread messages, all visible message keys,
   * and folder/category unread counts.
   * @param {Document} doc
   */
  scan(doc) {
    return {
      unreadMessages: [],
      allVisibleKeys: [],
      folderCounts: {}
    };
  }
}
