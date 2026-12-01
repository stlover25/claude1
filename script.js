(() => {
  'use strict';

  // ---------- 상수 ----------
  const COLS = 10;
  const ROWS = 20;
  const BLOCK = 30;        // 보드 한 칸 픽셀 크기
  const NEXT_BLOCK = 24;   // 다음 블록 미리보기 한 칸 크기
  const NEXT_SIZE = 5;     // 미리보기 캔버스 칸 수
  const LINE_SCORES = [0, 100, 300, 500, 800];
  const BEST_KEY = 'tetris-best';

  const COLORS = {
    I: '#22d3ee',
    O: '#facc15',
    T: '#a855f7',
    S: '#22c55e',
    Z: '#ef4444',
    J: '#3b82f6',
    L: '#f97316',
  };

  const SHAPES = {
    I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    O: [[1, 1], [1, 1]],
    T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
    J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
  };
  const KEYS = Object.keys(SHAPES);

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const boardCanvas = $('board');
  const ctx = boardCanvas.getContext('2d');
  const nextCanvas = $('next');
  const nctx = nextCanvas.getContext('2d');
  const scoreEl = $('score');
  const bestEl = $('best');
  const levelEl = $('level');
  const linesEl = $('lines');
  const overlay = $('overlay');
  const overlayTitle = $('overlay-title');
  const overlayText = $('overlay-text');
  const startBtn = $('start-btn');

  boardCanvas.width = COLS * BLOCK;
  boardCanvas.height = ROWS * BLOCK;
  nextCanvas.width = NEXT_SIZE * NEXT_BLOCK;
  nextCanvas.height = NEXT_SIZE * NEXT_BLOCK;

  // ---------- 상태 ----------
  let board = createBoard();
  let current = null;      // 조작 중인 블록 { key, matrix, x, y }
  let nextKey = null;
  let bag = [];            // 7-bag 방식 랜덤 블록 주머니
  let score = 0;
  let lines = 0;
  let level = 1;
  let best = loadBest();
  let state = 'ready';     // 'ready' | 'playing' | 'paused' | 'over'
  let dropCounter = 0;
  let lastTime = 0;

  // ---------- 저장소 (실패해도 게임은 동작) ----------
  function loadBest() {
    try {
      return Number(localStorage.getItem(BEST_KEY)) || 0;
    } catch (e) {
      return 0;
    }
  }

  function saveBest(value) {
    try {
      localStorage.setItem(BEST_KEY, String(value));
    } catch (e) {
      /* 저장 불가 환경은 무시 */
    }
  }

  // ---------- 유틸 ----------
  function createBoard() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function takeKey() {
    if (bag.length === 0) bag = shuffle([...KEYS]);
    return bag.pop();
  }

  function makePiece(key) {
    const matrix = SHAPES[key].map((row) => row.slice());
    return {
      key,
      matrix,
      x: Math.floor((COLS - matrix[0].length) / 2),
      y: 0,
    };
  }

  function rotateCW(m) {
    return m[0].map((_, c) => m.map((row) => row[c]).reverse());
  }

  function forEachCell(matrix, px, py, fn) {
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (matrix[r][c]) fn(px + c, py + r);
      }
    }
  }

  // 블록이 (x, y) 위치에 놓일 수 없는지 검사
  function collides(matrix, x, y) {
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix[r].length; c++) {
        if (!matrix[r][c]) continue;
        const nx = x + c;
        const ny = y + r;
        if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
        if (ny >= 0 && board[ny][nx]) return true;
      }
    }
    return false;
  }

  function ghostY() {
    let y = current.y;
    while (!collides(current.matrix, current.x, y + 1)) y++;
    return y;
  }

  // ---------- 블록 조작 ----------
  function spawn() {
    current = makePiece(nextKey);
    nextKey = takeKey();
    if (collides(current.matrix, current.x, current.y)) {
      gameOver();
    }
  }

  function move(dx) {
    if (!collides(current.matrix, current.x + dx, current.y)) {
      current.x += dx;
    }
  }

  // times=1: 시계 방향, times=3: 반시계 방향
  // 벽 및 블록에 막히면 좌우로 밀어내며(wall kick) 회전을 시도
  function rotate(times = 1) {
    if (current.key === 'O') return;
    let m = current.matrix;
    for (let i = 0; i < times; i++) m = rotateCW(m);
    for (const kick of [0, -1, 1, -2, 2]) {
      if (!collides(m, current.x + kick, current.y)) {
        current.matrix = m;
        current.x += kick;
        return;
      }
    }
  }

  function addScore(points) {
    score += points;
    updateHud();
  }

  function softDrop() {
    if (!collides(current.matrix, current.x, current.y + 1)) {
      current.y++;
      addScore(1);
      dropCounter = 0;
    } else {
      lockPiece();
    }
  }

  function hardDrop() {
    const target = ghostY();
    addScore((target - current.y) * 2);
    current.y = target;
    lockPiece();
  }

  function gravityStep() {
    if (!collides(current.matrix, current.x, current.y + 1)) {
      current.y++;
    } else {
      lockPiece();
    }
  }

  // 블록을 보드에 고정하고 줄 제거, 점수 계산, 다음 블록 생성
  function lockPiece() {
    forEachCell(current.matrix, current.x, current.y, (x, y) => {
      if (y >= 0) board[y][x] = current.key;
    });

    const cleared = clearLines();
    if (cleared > 0) {
      lines += cleared;
      addScore(LINE_SCORES[cleared] * level);
      level = Math.floor(lines / 10) + 1;
    }

    dropCounter = 0;
    spawn();
    updateHud();
  }

  function clearLines() {
    let cleared = 0;
    for (let r = ROWS - 1; r >= 0; r--) {
      if (board[r].every(Boolean)) {
        board.splice(r, 1);
        board.unshift(Array(COLS).fill(null));
        cleared++;
        r++; // 같은 인덱스를 다시 검사 (위에서 내려온 줄)
      }
    }
    return cleared;
  }

  // 레벨이 오를수록 낙하 간격이 짧아짐 (ms)
  function dropInterval() {
    return Math.max(60, 1000 * Math.pow(0.85, level - 1));
  }

  // ---------- 게임 흐름 ----------
  function newGame() {
    board = createBoard();
    score = 0;
    lines = 0;
    level = 1;
    bag = [];
    dropCounter = 0;
    nextKey = takeKey();
    state = 'playing';
    hideOverlay();
    spawn(); // 여기서 게임 오버가 날 수도 있으므로 state를 먼저 설정
    updateHud();
  }

  function gameOver() {
    state = 'over';
    if (score > best) {
      best = score;
      saveBest(best);
    }
    showOverlay('GAME OVER', `점수 ${score} · 라인 ${lines} · 레벨 ${level}`, '다시 시작');
    updateHud();
  }

  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      showOverlay('일시정지', 'P 키 또는 버튼을 누르면 계속합니다', '계속하기');
    } else if (state === 'paused') {
      state = 'playing';
      hideOverlay();
    }
  }

  function handleStart() {
    startBtn.blur();
    if (state === 'paused') {
      togglePause();
    } else {
      newGame();
    }
  }

  // ---------- HUD / 오버레이 ----------
  function updateHud() {
    scoreEl.textContent = score;
    bestEl.textContent = Math.max(best, score);
    levelEl.textContent = level;
    linesEl.textContent = lines;
  }

  function showOverlay(title, text, label) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    startBtn.textContent = label;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  // ---------- 렌더링 ----------
  function drawCell(c, x, y, size, color, alpha = 1) {
    const inset = 1;
    const px = x * size + inset;
    const py = y * size + inset;
    const s = size - inset * 2;

    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fillRect(px, py, s, s);
    c.fillStyle = 'rgba(255, 255, 255, 0.3)';   // 위쪽 하이라이트
    c.fillRect(px, py, s, 4);
    c.fillStyle = 'rgba(0, 0, 0, 0.25)';        // 아래쪽 그림자
    c.fillRect(px, py + s - 4, s, 4);
    c.globalAlpha = 1;
  }

  function drawGrid() {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < COLS; x++) {
      ctx.moveTo(x * BLOCK + 0.5, 0);
      ctx.lineTo(x * BLOCK + 0.5, ROWS * BLOCK);
    }
    for (let y = 1; y < ROWS; y++) {
      ctx.moveTo(0, y * BLOCK + 0.5);
      ctx.lineTo(COLS * BLOCK, y * BLOCK + 0.5);
    }
    ctx.stroke();
  }

  function drawBoard() {
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, boardCanvas.width, boardCanvas.height);
    drawGrid();

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const key = board[r][c];
        if (key) drawCell(ctx, c, r, BLOCK, COLORS[key]);
      }
    }
  }

  function drawCurrent() {
    if (!current) return;

    // 고스트 블록 (착지 예상 위치)
    const gy = ghostY();
    if (gy !== current.y) {
      forEachCell(current.matrix, current.x, gy, (x, y) => {
        if (y >= 0) drawCell(ctx, x, y, BLOCK, COLORS[current.key], 0.25);
      });
    }

    forEachCell(current.matrix, current.x, current.y, (x, y) => {
      if (y >= 0) drawCell(ctx, x, y, BLOCK, COLORS[current.key]);
    });
  }

  // 블록의 실제 차지 영역을 구해 미리보기 캔버스 가운데 정렬
  function drawNext() {
    nctx.fillStyle = '#0b1020';
    nctx.fillRect(0, 0, nextCanvas.width, nextCanvas.height);
    if (!nextKey) return;

    const m = SHAPES[nextKey];
    let minR = Infinity, maxR = -1, minC = Infinity, maxC = -1;
    m.forEach((row, r) => row.forEach((v, c) => {
      if (!v) return;
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      minC = Math.min(minC, c); maxC = Math.max(maxC, c);
    }));
    const w = maxC - minC + 1;
    const h = maxR - minR + 1;
    const ox = Math.floor((NEXT_SIZE - w) / 2) - minC;
    const oy = Math.floor((NEXT_SIZE - h) / 2) - minR;

    forEachCell(m, ox, oy, (x, y) => {
      drawCell(nctx, x, y, NEXT_BLOCK, COLORS[nextKey]);
    });
  }

  function draw() {
    drawBoard();
    drawCurrent();
    drawNext();
  }

  // ---------- 메인 루프 ----------
  function frame(time) {
    const delta = Math.min(time - lastTime, 100); // 탭 전환 직후 큰 점프 방지
    lastTime = time;

    if (state === 'playing') {
      dropCounter += delta;
      if (dropCounter > dropInterval()) {
        dropCounter = 0;
        gravityStep();
      }
    }

    draw();
    requestAnimationFrame(frame);
  }

  // ---------- 입력 ----------
  const KEY_ACTIONS = {
    ArrowLeft: () => move(-1),
    ArrowRight: () => move(1),
    ArrowDown: () => softDrop(),
    ArrowUp: () => rotate(1),
    x: () => rotate(1),
    X: () => rotate(1),
    z: () => rotate(3),
    Z: () => rotate(3),
    ' ': () => hardDrop(),
  };
  const REPEATABLE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown']);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (state !== 'playing') {
        e.preventDefault();
        handleStart();
      }
      return;
    }

    if (e.key === 'p' || e.key === 'P') {
      togglePause();
      return;
    }

    if (state !== 'playing') return;

    const action = KEY_ACTIONS[e.key];
    if (!action) return;
    if (e.repeat && !REPEATABLE_KEYS.has(e.key)) return;

    e.preventDefault();
    action();
  });

  startBtn.addEventListener('click', handleStart);

  // 모바일 터치 버튼 (누르고 있으면 연속 입력)
  const TOUCH_ACTIONS = {
    left: () => move(-1),
    right: () => move(1),
    down: () => softDrop(),
    rotate: () => rotate(1),
    drop: () => hardDrop(),
    pause: () => togglePause(),
  };
  const HOLD_ACTIONS = new Set(['left', 'right', 'down']);

  document.querySelectorAll('[data-action]').forEach((btn) => {
    const name = btn.dataset.action;
    let delayTimer = null;
    let repeatTimer = null;

    const run = () => {
      if (state === 'playing' || name === 'pause') TOUCH_ACTIONS[name]();
    };
    const stop = () => {
      clearTimeout(delayTimer);
      clearInterval(repeatTimer);
      delayTimer = null;
      repeatTimer = null;
    };

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      run();
      if (HOLD_ACTIONS.has(name)) {
        delayTimer = setTimeout(() => {
          repeatTimer = setInterval(run, 80);
        }, 200);
      }
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) =>
      btn.addEventListener(ev, stop)
    );
  });

  // 탭을 벗어나면 자동 일시정지
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') togglePause();
  });

  // ---------- 시작 ----------
  updateHud();
  showOverlay('TETRIS', 'Enter 키 또는 버튼을 눌러 시작하세요', '시작');
  requestAnimationFrame((t) => {
    lastTime = t;
    frame(t);
  });
})();
