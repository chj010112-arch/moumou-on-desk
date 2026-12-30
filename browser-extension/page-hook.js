(() => {
  if (window.__moumouExtFetchHooked) return;
  window.__moumouExtFetchHooked = true;

  const origFetch = window.fetch.bind(window);
  const READING = new Set(['read_knowledge_doc']);
  const SEARCHING = new Set([
    'query_store_db',
    'query_product_catalog',
    'web_search',
    'search_customers',
  ]);
  const DELIVERABLE = new Set(['export_excel', 'present_ui_card']);

  function emit(state, toolName = '') {
    try {
      window.postMessage(
        {
          __moumouExtBridge: 'chat-phase',
          state,
          toolName,
          origin: window.location.origin,
          title: document.title || window.location.host,
        },
        '*'
      );
    } catch {
      // ignore
    }
  }

  window.fetch = async function patchedFetch(...args) {
    const input = args[0];
    const init = args[1] || {};
    const urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const isChatPost = method === 'POST' && /(^|\/)api\/chat(\?|$)/.test(urlStr);

    if (!isChatPost) {
      return origFetch(...args);
    }

    let lastEmittedKey = '';
    function emitOnce(state, toolName = '') {
      const key = `${state}:${toolName}`;
      if (key === lastEmittedKey) return;
      lastEmittedKey = key;
      emit(state, toolName);
    }

    emitOnce('thinking');
    let res;
    try {
      res = await origFetch(...args);
    } catch (err) {
      emitOnce('error');
      throw err;
    }

    if (!res.ok) {
      emitOnce('error');
      return res;
    }

    try {
      const cloned = res.clone();
      if (cloned.body && cloned.body.getReader) {
        (async () => {
          const reader = cloned.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let sawDeliverable = false;
          let sawError = false;
          let awaitingApproval = false;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              const lines = buf.split(/\r?\n/);
              buf = lines.pop() || '';
              for (const line of lines) {
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (!payload || payload === '[DONE]') continue;
                try {
                  const obj = JSON.parse(payload);
                  const t = String(obj.type || '');
                  if (t === 'error') {
                    sawError = true;
                    emitOnce('error');
                  } else if (t === 'tool-approval-request') {
                    awaitingApproval = true;
                    emitOnce('waiting', String(obj.toolName || ''));
                  } else if (t === 'tool-input-start' || t === 'tool-input-available') {
                    const tn = String(obj.toolName || '');
                    if (DELIVERABLE.has(tn)) sawDeliverable = true;
                    if (READING.has(tn)) emitOnce('reading', tn);
                    else if (SEARCHING.has(tn)) emitOnce('searching', tn);
                    else emitOnce('working', tn);
                  } else if (t === 'text-delta' || t === 'text-start') {
                    emitOnce('working');
                  } else if (t === 'reasoning-delta' || t === 'reasoning-start') {
                    emitOnce('thinking');
                  }
                } catch {
                  // ignore non-json SSE line
                }
              }
            }
            if (!sawError && !awaitingApproval) {
              emitOnce(sawDeliverable ? 'celebrate' : 'done');
            }
          } catch {
            // 用户中途停止生成时优雅回落待机，不卡在忙碌态
            emitOnce('idle');
          }
        })();
      }
    } catch {
      // never interfere with page response
    }

    return res;
  };
})();
