(() => {
  'use strict';

  // 이용을 허용할 단지명 목록 (공백은 무시하고 비교)
  const ALLOWED_COMPLEXES = ['독립문극동아파트'];
  const FLAG_KEY = 'resident-verified';

  const form = document.getElementById('form');
  const complexEl = document.getElementById('complex');
  const dongEl = document.getElementById('dong');
  const hoEl = document.getElementById('ho');
  const resultEl = document.getElementById('result');
  const nextWrap = document.getElementById('next-wrap');

  const normalize = (s) => s.replace(/\s+/g, '');
  const isDigits = (s) => /^\d{1,4}$/.test(s);

  function show(message, ok) {
    resultEl.textContent = message;
    resultEl.className = ok ? 'ok' : 'fail';
  }

  // 확인 결과만 저장 (동/호, 단지명은 저장하지 않음). 저장 불가 환경은 무시.
  function setVerified(value) {
    try {
      sessionStorage.setItem(FLAG_KEY, value ? '1' : '0');
    } catch (e) {
      /* 저장 불가 환경은 무시 */
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();

    const complex = normalize(complexEl.value.trim());
    const dong = dongEl.value.trim();
    const ho = hoEl.value.trim();

    // 확인이 끝나면 동/호는 바로 지운다
    dongEl.value = '';
    hoEl.value = '';

    nextWrap.hidden = true;

    if (!complex || !dong || !ho) {
      setVerified(false);
      show('단지명, 동, 호를 모두 입력해 주세요.', false);
      return;
    }

    if (!isDigits(dong) || !isDigits(ho)) {
      setVerified(false);
      show('동과 호는 숫자로 입력해 주세요.', false);
      return;
    }

    if (!ALLOWED_COMPLEXES.includes(complex)) {
      setVerified(false);
      show('이 단지의 입주민만 이용할 수 있습니다.', false);
      return;
    }

    setVerified(true);
    show('확인되었습니다. 이용할 수 있습니다.', true);
    nextWrap.hidden = false;
  });
})();
