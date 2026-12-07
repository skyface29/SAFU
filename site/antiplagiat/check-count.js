/* Считаем только открытые отчёты проверки заимствований, не СТО. Документы и оценки не отправляются. */
(function () {
  'use strict';
  const widget = document.getElementById('checkCount');
  if (!widget) return;
  const number = widget.querySelector('[data-check-number]');
  const state = widget.querySelector('[data-check-state]');
  const url = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '/pulse' : 'https://functions.yandexcloud.net/d4e43red8p3b1m9jftnf';
  const browserId = /^[A-Za-z0-9_-]{8,40}$/;
  const pollMs = 30000;
  let id, count = null, inside = false, timer, reading, generation = 0;
  let inFlight = 0;

  function getBrowserId() {
    try {
      const current = localStorage.getItem('arktika.pid');
      if (current && browserId.test(current)) return current;
    } catch {}
    if (!id) id = Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('arktika.pid', id); } catch {}
    return id;
  }

  function post(body, signal, keepalive = false) {
    return fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body),
      mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
      signal, keepalive,
    });
  }

  function apply(value) {
    if (!Number.isSafeInteger(value) || value < 0) return false;
    if (count !== value) {
      count = value;
      number.textContent = count.toLocaleString('ru-RU');
      number.hidden = false;
    }
    if (state.textContent !== 'С начала учёта') state.textContent = 'С начала учёта';
    return true;
  }

  function failed() {
    const label = count === null ? 'Счётчик пока недоступен' : 'Последнее полученное значение';
    if (state.textContent !== label) state.textContent = label;
  }

  function visible() {
    return inside && document.visibilityState === 'visible' && document.body.dataset.mode === 'check' && navigator.onLine !== false;
  }

  function sync() {
    clearTimeout(timer);
    if (!visible()) { reading?.abort(); return; }
    if (!reading) timer = setTimeout(refresh, 0);
  }

  async function refresh() {
    if (reading || !visible()) return;
    const ctrl = reading = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    const readGeneration = generation;
    try {
      const r = await post({ ev: 'check-count' }, ctrl.signal);
      const data = r.ok ? await r.json() : null;
      if (readGeneration === generation && visible() && !apply(data?.n)) failed();
    } catch {
      if (readGeneration === generation && visible()) failed();
    } finally {
      clearTimeout(timeout);
      reading = null;
      if (visible()) timer = setTimeout(refresh, readGeneration === generation ? pollMs : 0);
    }
  }

  function observe(e) { inside = e; sync(); }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => observe(entry.isIntersecting)).observe(widget);
  } else {
    const scan = () => {
      const rect = widget.getBoundingClientRect();
      const shown = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
      if (inside !== shown) observe(shown);
    };
    addEventListener('scroll', scan, { passive: true });
    addEventListener('resize', scan);
    new MutationObserver(scan).observe(document.body, { attributes: true, attributeFilter: ['data-mode'] });
    scan();
  }
  document.addEventListener('visibilitychange', sync);
  addEventListener('online', sync);
  addEventListener('offline', () => { if (inside) failed(); sync(); });

  window.IcebergCheckCount = Object.freeze({
    complete() {
      if (!crypto.randomUUID) return;
      const body = { ev: 'check', s: getBrowserId(), id: Date.now() + '-' + crypto.randomUUID() };
      inFlight++;
      const record = async () => {
        for (const delay of [0, 2000, 10000]) {
          if (delay) await new Promise(resolve => setTimeout(resolve, delay));
          const ctrl = new AbortController();
          const timeout = setTimeout(() => ctrl.abort(), 8000);
          try {
            const r = await post(body, ctrl.signal, true);
            if (r.ok) {
              const data = await r.json();
              if (Number.isSafeInteger(data?.n) && data.n >= 0 && typeof data.recorded === 'boolean') {
                generation++;
                // Concurrent completions can finish out of order. An authoritative read follows.
                if (inFlight === 1 && (count === null || data.n >= count)) apply(data.n);
                return;
              }
              return; // older endpoint, not a counted event
            }
            if (r.status < 500 && r.status !== 408) return;
          } catch {
            // Retry the same id after transient network failure, never invent a count.
          } finally { clearTimeout(timeout); }
        }
      };
      void record().finally(() => { inFlight--; if (inFlight === 0) sync(); });
    },
  });
})();
