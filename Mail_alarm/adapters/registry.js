import { gmailAdapter } from './gmail.js';

export const ADAPTERS = [
  gmailAdapter
];

export function getAdapterForUrl(url) {
  if (!url) return null;
  for (const adapter of ADAPTERS) {
    if (adapter.matchesUrl(url)) {
      return adapter;
    }
  }
  return null;
}

export function getOriginPatternForUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}
