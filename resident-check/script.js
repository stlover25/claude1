(() => {
  'use strict';

  // 서버가 발급한 세션 토큰만 보관 (동/호·단지명은 저장하지 않음)
  const TOKEN_KEY = 'booking-token';

  const form = document.getElementById('form');
  const complexEl = document.getElementById('complex');
  const dongEl = document.getElementById('dong');
  const hoEl = document.getElementById('ho');
  const resultEl = document.getElementById('result');
  const nextWrap = document.getElementById('next-wrap');
  const submitBtn = form.querySelector('button[type=submit]');

  function show(message, ok) {
    resultEl.textContent = message;
    resultEl.className = ok ? 'ok' : 'fail';
  }

  function saveToken(token) {
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
    } catch (e) {
      /* 저장 불가 환경은 무시 */
    }
  }

  function clearToken() {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch (e) {
      /* 저장 불가 환경은 무시 */
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const complex = complexEl.value.trim();
    const dong = dongEl.value.trim();
    const ho = hoEl.value.trim();

    // 입력값을 전송한 뒤 동/호 칸은 바로 비운다
    dongEl.value = '';
    hoEl.value = '';
    nextWrap.hidden = true;

    if (!complex || !dong || !ho) {
      clearToken();
      show('단지명, 동, 호를 모두 입력해 주세요.', false);
      return;
    }

    submitBtn.disabled = true;
    show('확인 중...', false);

    try {
      const res = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ complex, dong, ho }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        saveToken(data.token);
        show('확인되었습니다. 이용할 수 있습니다.', true);
        nextWrap.hidden = false;
      } else {
        clearToken();
        show(data.error || '확인에 실패했습니다.', false);
      }
    } catch (err) {
      clearToken();
      show('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.', false);
    } finally {
      submitBtn.disabled = false;
    }
  });
})();
