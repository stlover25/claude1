(() => {
  'use strict';

  const TOKEN_KEY = 'booking-token';  // resident-check 페이지가 저장한 세션 토큰
  const FIRST_HOUR = 6;               // 서버 설정과 동일해야 함
  const LAST_HOUR = 21;
  const REFRESH_MS = 30 * 1000;       // 다른 사용자의 예약 반영 주기

  const $ = (id) => document.getElementById(id);
  const gate = $('gate');
  const app = $('app');
  const form = $('booking-form');
  const courtEl = $('court');
  const dateEl = $('date');
  const timeEl = $('time');
  const msgEl = $('msg');
  const listEl = $('list');
  const emptyEl = $('empty');
  const logoutBtn = $('logout');
  const submitBtn = form.querySelector('.primary');

  let refreshTimer = null;

  function getToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch (e) {
      return null;
    }
  }

  function clearToken() {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch (e) {
      /* 저장 불가 환경은 무시 */
    }
  }

  function show(message, ok) {
    msgEl.textContent = message;
    msgEl.className = ok ? 'msg ok' : 'msg fail';
  }

  function showGate() {
    stopRefresh();
    app.hidden = true;
    gate.hidden = false;
  }

  function showApp() {
    gate.hidden = true;
    app.hidden = false;
    loadBookings();
    stopRefresh();
    refreshTimer = setInterval(loadBookings, REFRESH_MS);
  }

  function stopRefresh() {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  // 서버 API 호출. 토큰이 없거나 만료되면(401) 확인 화면으로 돌려보냄
  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body) headers['Content-Type'] = 'application/json';

    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));

    if (res.status === 401) {
      clearToken();
      showGate();
      throw new Error(data.error || '입주민 확인이 필요합니다.');
    }
    if (!res.ok) {
      const err = new Error(data.error || '요청에 실패했습니다.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function renderList(bookings) {
    listEl.innerHTML = '';
    emptyEl.hidden = bookings.length > 0;

    bookings.forEach((b) => {
      const li = document.createElement('li');

      const text = document.createElement('span');
      text.textContent = `${b.court}번 코트 · ${b.date} ${b.time}${b.mine ? ' (내 예약)' : ''}`;
      li.appendChild(text);

      if (b.mine) {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'ghost';
        cancel.textContent = '취소';
        cancel.addEventListener('click', () => cancelBooking(b.id));
        li.appendChild(cancel);
      }

      listEl.appendChild(li);
    });
  }

  async function loadBookings() {
    try {
      const { bookings } = await api('/api/bookings');
      renderList(bookings);
    } catch (err) {
      if (err.status) show(err.message, false);
    }
  }

  async function cancelBooking(id) {
    try {
      await api(`/api/bookings/${id}`, { method: 'DELETE' });
      show('예약을 취소했습니다.', true);
      await loadBookings();
    } catch (err) {
      if (err.status) show(err.message, false);
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const body = {
      court: Number(courtEl.value),
      date: dateEl.value,
      time: timeEl.value,
    };
    if (!body.date) {
      show('날짜를 선택해 주세요.', false);
      return;
    }

    submitBtn.disabled = true;
    try {
      await api('/api/bookings', { method: 'POST', body: JSON.stringify(body) });
      show('예약이 완료되었습니다.', true);
      await loadBookings();
    } catch (err) {
      if (err.status) show(err.message, false);
    } finally {
      submitBtn.disabled = false;
    }
  });

  logoutBtn.addEventListener('click', async () => {
    const token = getToken();
    try {
      await fetch('/api/logout', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch (e) {
      /* 서버 연결 실패해도 로컬 토큰은 지움 */
    }
    clearToken();
    showGate();
  });

  // ---------- 초기화 ----------
  const pad = (n) => String(n).padStart(2, '0');
  const today = new Date();
  dateEl.min = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  dateEl.value = dateEl.min;

  for (let h = FIRST_HOUR; h <= LAST_HOUR; h++) {
    const label = `${pad(h)}:00`;
    const opt = document.createElement('option');
    opt.value = label;
    opt.textContent = `${label} - ${pad(h + 1)}:00`;
    timeEl.appendChild(opt);
  }

  if (getToken()) {
    showApp();
  } else {
    showGate();
  }
})();
