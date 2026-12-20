(function () {
  'use strict';

  const TAG = '[tm-timestamps]';
  const STAMP_RE = /\[sent [^\]\n]+\]\s*$/;
  const DEFAULTS = { enabled: true, dryRun: false, debug: false };

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function zoneName(date, timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short', timeZone }).formatToParts(date);
      const part = parts.find((p) => p.type === 'timeZoneName');
      return part ? part.value : '';
    } catch (e) {
      return '';
    }
  }

  function formatStamp(date, timeZone) {
    const opts = { timeZone, hourCycle: 'h23' };
    const get = (o) => new Intl.DateTimeFormat('en-US', { ...opts, ...o }).format(date);
    const weekday = get({ weekday: 'short' });
    const year = get({ year: 'numeric' });
    const month = pad(get({ month: 'numeric' }));
    const day = pad(get({ day: 'numeric' }));
    const hour = pad(Number(get({ hour: 'numeric' })) % 24);
    const minute = pad(get({ minute: 'numeric' }));
    const zone = zoneName(date, timeZone);
    return `[sent ${weekday} ${year}-${month}-${day} ${hour}:${minute}${zone ? ' ' + zone : ''}]`;
  }

  function normalize(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function textOf(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content
      .filter((p) => p && typeof p.text === 'string' && (p.type === 'text' || p.type === 'input_text'))
      .map((p) => p.text)
      .join('\n');
  }

  function detectFormat(body) {
    if (!body || typeof body !== 'object' || typeof body.model !== 'string') return null;
    if (Array.isArray(body.input)) return { kind: 'responses', items: body.input, partType: 'input_text' };
    if (Array.isArray(body.messages)) return { kind: 'chat', items: body.messages, partType: 'text' };
    return null;
  }

  function isUserItem(item) {
    return item && item.role === 'user' && (item.type === undefined || item.type === 'message');
  }

  function appendStamp(item, stamp, partType) {
    if (typeof item.content === 'string') {
      if (STAMP_RE.test(item.content)) return false;
      item.content = `${item.content}\n\n${stamp}`;
      return true;
    }
    if (!Array.isArray(item.content)) return false;
    for (let i = item.content.length - 1; i >= 0; i--) {
      const part = item.content[i];
      if (part && typeof part.text === 'string' && (part.type === 'text' || part.type === 'input_text')) {
        if (STAMP_RE.test(part.text)) return false;
        part.text = `${part.text}\n\n${stamp}`;
        return true;
      }
    }
    item.content.push({ type: partType, text: stamp });
    return true;
  }

  function sameMessage(payloadText, storedText) {
    const p = normalize(payloadText);
    const s = normalize(storedText);
    if (!s) return false;
    return p === s || p.startsWith(s + ' ');
  }

  function planStamps(body, chat, now, timeZone) {
    const fmt = detectFormat(body);
    if (!fmt || !chat || !Array.isArray(chat.messages)) return null;

    const stored = chat.messages
      .filter((m) => m && m.role === 'user')
      .map((m) => ({ text: textOf(m.content), createdAt: m.createdAt }));
    const payloadIdx = [];
    fmt.items.forEach((item, i) => {
      if (isUserItem(item)) payloadIdx.push(i);
    });
    if (!payloadIdx.length) return null;

    const plan = [];
    let j = stored.length - 1;
    for (let k = payloadIdx.length - 1; k >= 0; k--) {
      const idx = payloadIdx[k];
      const text = textOf(fmt.items[idx].content);
      if (j >= 0 && sameMessage(text, stored[j].text)) {
        const ts = stored[j].createdAt ? new Date(stored[j].createdAt) : null;
        plan.push({ index: idx, source: ts && !isNaN(ts) ? 'createdAt' : 'none', date: ts && !isNaN(ts) ? ts : null });
        j--;
      } else if (k === payloadIdx.length - 1) {
        plan.push({ index: idx, source: 'unmatched-newest', date: null });
      } else {
        plan.push({ index: idx, source: 'mismatch-stop', date: null });
        break;
      }
    }

    const matchedAny = plan.some((p) => p.source === 'createdAt' || p.source === 'none');
    const newest = plan[0];
    if (newest && newest.source === 'unmatched-newest') {
      if (matchedAny || stored.length === 0) {
        newest.source = 'now';
        newest.date = now;
      }
    }
    if (!matchedAny && !(newest && newest.source === 'now')) return null;

    const out = JSON.parse(JSON.stringify(body));
    const outFmt = detectFormat(out);
    for (const p of plan) {
      if (!p.date) continue;
      p.stamp = formatStamp(p.date, timeZone);
      p.applied = appendStamp(outFmt.items[p.index], p.stamp, outFmt.partType);
    }
    return { body: out, plan, kind: fmt.kind };
  }

  function hasUserMessage(chat) {
    return !!(chat && Array.isArray(chat.messages) && chat.messages.some((m) => m && m.role === 'user'));
  }

  async function waitForChat(read, attempts = 6, delayMs = 100) {
    let chat = null;
    for (let i = 0; i < attempts; i++) {
      chat = await read();
      if (hasUserMessage(chat)) return chat;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
    }
    return chat;
  }

  function isChatBody(body) {
    return detectFormat(body) !== null;
  }

  const core = { formatStamp, planStamps, waitForChat, isChatBody, textOf, sameMessage, STAMP_RE };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = core;
  }
  if (typeof window === 'undefined' || window.__tmTimestampsInstalled) return;
  window.__tmTimestampsInstalled = true;

  function config() {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem('tmTimestamps.config') || '{}') || {};
    } catch (e) {
      stored = {};
    }
    return { ...DEFAULTS, ...stored, ...(window.__tmTimestampsConfig || {}) };
  }

  function currentChatId() {
    const hash = (location.hash || '').replace(/^#/, '');
    return new URLSearchParams(hash).get('chat');
  }

  function readChat(chatId) {
    return new Promise((resolve) => {
      if (!chatId) return resolve(null);
      const req = indexedDB.open('keyval-store');
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const get = db.transaction('keyval', 'readonly').objectStore('keyval').get(`CHAT_${chatId}`);
          get.onsuccess = () => {
            db.close();
            resolve(get.result || null);
          };
          get.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch (e) {
          db.close();
          resolve(null);
        }
      };
    });
  }

  function isCandidateUrl(url) {
    try {
      const u = new URL(url, location.href);
      if (u.origin === location.origin) return false;
      return !/(^|\.)typingmind\.com$/i.test(u.hostname);
    } catch (e) {
      return false;
    }
  }

  const history = [];
  function record(entry) {
    history.push(entry);
    if (history.length > 20) history.shift();
  }

  const originalFetch = window.fetch;
  window.fetch = async function (input, init) {
    const cfg = config();
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      if (cfg.enabled && init && typeof init.body === 'string' && url && isCandidateUrl(url) && /"(input|messages)"\s*:/.test(init.body)) {
        const body = JSON.parse(init.body);
        if (!isChatBody(body)) return originalFetch(input, init);
        const chat = await waitForChat(() => readChat(currentChatId()));
        const chatId = currentChatId();
        const result = planStamps(body, chat, new Date());
        const host = new URL(url, location.href).host;
        if (result) {
          const summary = result.plan.map((p) => ({ index: p.index, source: p.source, stamp: p.stamp || null, applied: !!p.applied }));
          record({ at: new Date().toISOString(), host, chatId, kind: result.kind, dryRun: cfg.dryRun, plan: summary });
          if (cfg.debug || cfg.dryRun) console.info(TAG, cfg.dryRun ? 'dry-run' : 'stamped', host, summary);
          if (!cfg.dryRun) init = { ...init, body: JSON.stringify(result.body) };
        } else {
          record({ at: new Date().toISOString(), host, chatId, skipped: chat ? 'no-match' : 'no-chat' });
          if (cfg.debug || cfg.dryRun) console.info(TAG, 'skipped', host, chat ? 'no matching user messages' : 'no chat record');
        }
      }
    } catch (e) {
      console.warn(TAG, 'left request unchanged after error', e);
    }
    return originalFetch(input, init);
  };

  window.__tmTimestamps = { core, config, history, readChat, currentChatId };
  console.info(TAG, 'installed', config());
})();
