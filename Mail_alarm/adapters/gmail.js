import {
  BaseAdapter,
  extractEmailFromString,
  normalizeText,
  parseCountFromTitle,
  simpleHash
} from './adapter-interface.js';

const IGNORED_FOLDERS = new Set([
  'drafts',
  'draft',
  'sent',
  'sent mail',
  'snoozed',
  'scheduled',
  'trash',
  'bin',
  'chats'
]);

function parseNumericBadge(text) {
  if (!text) return null;
  const cleaned = text.replace(/,/g, '').trim();
  const match = cleaned.match(/^(\d{1,6})$/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export class GmailAdapter extends BaseAdapter {
  constructor() {
    super({
      id: 'gmail',
      name: 'Gmail',
      originPatterns: ['https://mail.google.com/*']
    });
  }

  matchesUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.hostname === 'mail.google.com';
    } catch {
      return false;
    }
  }

  isLoggedOut(doc, url) {
    try {
      const parsed = new URL(url);
      if (parsed.hostname === 'accounts.google.com') {
        return true;
      }
      if (/ServiceLogin|signin|Logout/i.test(parsed.pathname + parsed.search)) {
        return true;
      }
    } catch {
      // Ignore URL parse errors
    }

    const hasLoginInput = Boolean(
      doc.querySelector('input[type="email"], form[action*="ServiceLogin"]')
    );
    const hasMainUi = Boolean(
      doc.querySelector('div[role="main"], div[role="navigation"]')
    );
    return hasLoginInput && !hasMainUi;
  }

  getAccountInfo(doc, url) {
    const candidates = [
      doc.querySelector('a[aria-label*="Google Account"]')?.getAttribute('aria-label'),
      doc.querySelector('a[aria-label*="@"]')?.getAttribute('aria-label'),
      doc.querySelector('button[aria-label*="@"]')?.getAttribute('aria-label'),
      doc.querySelector('[data-email]')?.getAttribute('data-email'),
      doc.title
    ];

    for (const candidate of candidates) {
      const email = extractEmailFromString(candidate);
      if (email) {
        return { account: email };
      }
    }

    const indexMatch = (url || '').match(/\/mail\/u\/(\d+)/);
    if (indexMatch) {
      return { account: `Account #${Number.parseInt(indexMatch[1], 10) + 1}` };
    }
    return { account: 'Gmail Account' };
  }

  parseTitleUnreadCount(title) {
    return parseCountFromTitle(title);
  }

  getObservedRoot(doc) {
    return doc.body || doc.documentElement;
  }

  scan(doc) {
    const unreadMessages = [];
    const allVisibleKeys = [];
    const folderCounts = {};

    const mainRoot = doc.querySelector('div[role="main"]') || doc;
    const rows = mainRoot.querySelectorAll('tr.zA');

    for (const row of rows) {
      const threadId =
        row.getAttribute('data-legacy-thread-id') ||
        row.getAttribute('data-thread-id') ||
        row.querySelector('[data-legacy-thread-id]')?.getAttribute('data-legacy-thread-id') ||
        row.querySelector('[data-thread-id]')?.getAttribute('data-thread-id') ||
        '';

      const lastMsgId =
        row.getAttribute('data-legacy-last-message-id') ||
        row.querySelector('[data-legacy-last-message-id]')?.getAttribute('data-legacy-last-message-id') ||
        '';

      const sender = normalizeText(
        row.querySelector('.yW span[email]')?.getAttribute('email') ||
        row.querySelector('.yW .zF, .yW .yP, .yW')?.textContent
      );
      const subject = normalizeText(
        row.querySelector('.bog, .bqe')?.textContent
      );
      const dateText = normalizeText(
        row.querySelector('td.xW span[title], td.xW span')?.getAttribute('title') ||
        row.querySelector('td.xW')?.textContent
      );

      const stableId = threadId || `g_${simpleHash(`${sender}|${subject}|${dateText}`)}`;
      const key = `${stableId}:${lastMsgId || dateText}`;
      allVisibleKeys.push(key);

      if (row.classList.contains('zE')) {
        unreadMessages.push({
          id: stableId,
          key,
          sender,
          subject
        });
      }
    }

    // Category tabs: Primary, Promotions, Social, Updates, Forums
    const tabs = doc.querySelectorAll('div[role="tab"]');
    for (const tab of tabs) {
      const rawLabel = normalizeText(
        tab.querySelector('.aKz')?.textContent ||
        tab.getAttribute('aria-label') ||
        ''
      );
      if (!rawLabel) continue;
      const folderName = rawLabel.split(',')[0].replace(/\s+\d+.*$/, '').trim();
      const badgeEl = tab.querySelector('.aDG, .bsU');
      let count = parseNumericBadge(badgeEl?.textContent);
      if (count === null) {
        const aria = tab.getAttribute('aria-label') || '';
        const newMatch = aria.match(/(\d{1,5})\s+(?:new|unread)/i);
        count = newMatch ? Number.parseInt(newMatch[1], 10) : 0;
      }
      if (folderName) {
        folderCounts[`tab:${folderName.toLowerCase()}`] = count;
      }
    }

    // Left sidebar folders & custom labels
    const navItems = doc.querySelectorAll(
      'div[role="navigation"] div.TN, div[role="navigation"] [role="treeitem"]'
    );
    for (const item of navItems) {
      const linkEl = item.querySelector('a[aria-label], a');
      const nameEl = item.querySelector('.nU a, .nU');
      const rawName = normalizeText(nameEl?.textContent || linkEl?.getAttribute('aria-label') || '');
      if (!rawName) continue;

      const cleanName = rawName.replace(/\s+\d[\d,]*\s*(unread)?$/i, '').trim();
      const lowerName = cleanName.toLowerCase();
      if (!lowerName || IGNORED_FOLDERS.has(lowerName)) continue;

      const badgeEl = item.querySelector('.bsU');
      let count = parseNumericBadge(badgeEl?.textContent);
      if (count === null) {
        const aria = linkEl?.getAttribute('aria-label') || item.getAttribute('aria-label') || '';
        const unreadMatch = aria.match(/(\d{1,6})\s*unread/i);
        count = unreadMatch ? Number.parseInt(unreadMatch[1], 10) : 0;
      }
      folderCounts[`label:${lowerName}`] = count;
    }

    return {
      unreadMessages,
      allVisibleKeys,
      folderCounts
    };
  }
}

export const gmailAdapter = new GmailAdapter();
