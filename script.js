(() => {
  'use strict';

  // ---------- 상수 ----------
  const COLS = 10;
  const ROWS = 20;
  const BLOCK = 30;        // 보드 한 칸 픽셀 크기
  const NEXT_BLOCK = 24;   // 다음 블록 미리보기 한 칸 크기
  const NEXT_SIZE = 5;     // 미리보기 캔버스 칸 수
  const LINE_SCORES = [0, 100, 300, 500, 800];
  const ATTACK_LINES = [0, 0, 1, 2, 4]; // 지운 줄 수 → 상대에게 보내는 방해 줄
  const GARBAGE = 'G';

  const COLORS = {
    I: '#22d3ee',
    O: '#facc15',
    T: '#a855f7',
    S: '#22c55e',
    Z: '#ef4444',
    J: '#3b82f6',
    L: '#f97316',
    G: '#64748b', // 방해 줄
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

  // 키 배치 (e.code 기준이라 키보드 배열과 무관)
  const CONTROLS = {
    p1: { left: 'KeyA', right: 'KeyD', rotate: 'KeyW', rotateCCW: 'KeyQ', down: 'KeyS', drop: 'KeyF' },
    p2: { left: 'ArrowLeft', right: 'ArrowRight', rotate: 'ArrowUp', rotateCCW: 'ShiftRight', down: 'ArrowDown', drop: 'Enter' },
  };
  const REPEATABLE = new Set(['left', 'right', 'down']);
  const LABEL = { p1: '1P', p2: '2P' };

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const overlay = $('overlay');
  const overlayTitle = $('overlay-title');
  const overlayText = $('overlay-text');
  const startBtn = $('start-btn');

  // ---------- 공통 유틸 ----------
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

  function makePiece(key) {
    const matrix = SHAPES[key].map((row) => row.slice());
    return { key, matrix, x: Math.floor((COLS - matrix[0].length) / 2), y: 0 };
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

  function drawCell(c, x, y, size, color, alpha = 1) {
    const inset = 1;
    const px = x * size + inset;
    const py = y * size + inset;
    const s = size - inset * 2;

    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fillRect(px, py, s, s);
    c.fillStyle = 'rgba(255, 255, 255, 0.3)';
    c.fillRect(px, py, s, 4);
    c.fillStyle = 'rgba(0, 0, 0, 0.25)';
    c.fillRect(px, py + s - 4, s, 4);
    c.globalAlpha = 1;
  }

  // ---------- 플레이어 (보드 하나 + 블록 조작) ----------
  class Player {
    constructor(id, els, game) {
      this.id = id;
      this.els = els;
      this.game = game;
      this.opponent = null;
      this.ctx = els.board.getContext('2d');
      this.nctx = els.next.getContext('2d');
      this.clearState();
    }

    clearState() {
      this.board = createBoard();
      this.current = null;
      this.nextKey = null;
      this.bag = [];
      this.score = 0;
      this.lines = 0;
      this.level = 1;
      this.pending = 0;      // 아직 적용되지 않은 받을 방해 줄 수
      this.dropCounter = 0;
      this.alive = true;
    }

    start() {
      this.clearState();
      this.nextKey = this.takeKey();
      this.spawn();
      this.updateHud();
    }

    takeKey() {
      if (this.bag.length === 0) this.bag = shuffle([...KEYS]);
      return this.bag.pop();
    }

    spawn() {
      this.current = makePiece(this.nextKey);
      this.nextKey = this.takeKey();
      if (this.collides(this.current.matrix, this.current.x, this.current.y)) {
        this.topOut();
      }
    }

    topOut() {
      if (!this.alive) return;
      this.alive = false;
      this.current = null;
      this.game.onTopOut(this);
    }

    collides(matrix, x, y) {
      for (let r = 0; r < matrix.length; r++) {
        for (let c = 0; c < matrix[r].length; c++) {
          if (!matrix[r][c]) continue;
          const nx = x + c;
          const ny = y + r;
          if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
          if (ny >= 0 && this.board[ny][nx]) return true;
        }
      }
      return false;
    }

    canMoveDown() {
      return !this.collides(this.current.matrix, this.current.x, this.current.y + 1);
    }

    ghostY() {
      let y = this.current.y;
      while (!this.collides(this.current.matrix, this.current.x, y + 1)) y++;
      return y;
    }

    dropInterval() {
      return Math.max(60, 1000 * Math.pow(0.85, this.level - 1));
    }

    // ---------- 조작 ----------
    act(action) {
      switch (action) {
        case 'left': this.move(-1); break;
        case 'right': this.move(1); break;
        case 'down': this.softDrop(); break;
        case 'rotate': this.rotate(1); break;
        case 'rotateCCW': this.rotate(3); break;
        case 'drop': this.hardDrop(); break;
      }
    }

    move(dx) {
      if (!this.collides(this.current.matrix, this.current.x + dx, this.current.y)) {
        this.current.x += dx;
      }
    }

    // times=1: 시계, times=3: 반시계. 막히면 좌우로 밀어내며 회전
    rotate(times) {
      if (this.current.key === 'O') return;
      let m = this.current.matrix;
      for (let i = 0; i < times; i++) m = rotateCW(m);
      for (const kick of [0, -1, 1, -2, 2]) {
        if (!this.collides(m, this.current.x + kick, this.current.y)) {
          this.current.matrix = m;
          this.current.x += kick;
          return;
        }
      }
    }

    addScore(points) {
      this.score += points;
      this.updateHud();
    }

    softDrop() {
      if (this.canMoveDown()) {
        this.current.y++;
        this.dropCounter = 0;
        this.addScore(1);
      } else {
        this.lock();
      }
    }

    hardDrop() {
      const target = this.ghostY();
      this.addScore((target - this.current.y) * 2);
      this.current.y = target;
      this.lock();
    }

    gravity() {
      if (this.canMoveDown()) {
        this.current.y++;
      } else {
        this.lock();
      }
    }

    // ---------- 고정 / 줄 제거 / 방해 줄 ----------
    lock() {
      forEachCell(this.current.matrix, this.current.x, this.current.y, (x, y) => {
        if (y >= 0) this.board[y][x] = this.current.key;
      });

      const cleared = this.clearLines();
      if (cleared > 0) {
        this.lines += cleared;
        this.addScore(LINE_SCORES[cleared] * this.level);
        this.level = Math.floor(this.lines / 10) + 1;

        // 내가 받을 방해 줄을 먼저 상쇄하고, 남은 만큼 상대에게 보냄
        const attack = ATTACK_LINES[cleared];
        const cancel = Math.min(this.pending, attack);
        this.pending -= cancel;
        if (attack - cancel > 0) {
          this.game.sendGarbage(this.opponent, attack - cancel);
        }
      }

      // 상쇄하고 남은 방해 줄 적용
      if (this.pending > 0) {
        const n = this.pending;
        this.pending = 0;
        if (!this.addGarbage(n)) {
          this.current = null;
          this.topOut();
          return;
        }
      }

      this.dropCounter = 0;
      this.spawn();
      this.updateHud();
    }

    clearLines() {
      let cleared = 0;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (this.board[r].every(Boolean)) {
          this.board.splice(r, 1);
          this.board.unshift(Array(COLS).fill(null));
          cleared++;
          r++;
        }
      }
      return cleared;
    }

    // 아래에서 방해 줄을 올림. 천장 줄에 블록이 있으면 false (탑아웃)
    addGarbage(n) {
      for (let i = 0; i < n; i++) {
        if (this.board[0].some(Boolean)) return false;
        this.board.shift();
        const row = Array(COLS).fill(GARBAGE);
        row[Math.floor(Math.random() * COLS)] = null;
        this.board.push(row);
      }
      return true;
    }

    // ---------- 표시 ----------
    updateHud() {
      const p = this.id;
      $(`${p}-score`).textContent = this.score;
      $(`${p}-level`).textContent = this.level;
      $(`${p}-lines`).textContent = this.lines;
      $(`${p}-garbage`).textContent = this.pending;
    }

    drawBoard() {
      const c = this.ctx;
      c.fillStyle = '#0b1020';
      c.fillRect(0, 0, this.els.board.width, this.els.board.height);

      c.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      c.lineWidth = 1;
      c.beginPath();
      for (let x = 1; x < COLS; x++) {
        c.moveTo(x * BLOCK + 0.5, 0);
        c.lineTo(x * BLOCK + 0.5, ROWS * BLOCK);
      }
      for (let y = 1; y < ROWS; y++) {
        c.moveTo(0, y * BLOCK + 0.5);
        c.lineTo(COLS * BLOCK, y * BLOCK + 0.5);
      }
      c.stroke();

      for (let r = 0; r < ROWS; r++) {
        for (let col = 0; col < COLS; col++) {
          const key = this.board[r][col];
          if (key) drawCell(c, col, r, BLOCK, COLORS[key]);
        }
      }
    }

    drawCurrent() {
      if (!this.current || !this.alive) return;
      const c = this.ctx;
      const key = this.current.key;

      const gy = this.ghostY();
      if (gy !== this.current.y) {
        forEachCell(this.current.matrix, this.current.x, gy, (x, y) => {
          if (y >= 0) drawCell(c, x, y, BLOCK, COLORS[key], 0.25);
        });
      }
      forEachCell(this.current.matrix, this.current.x, this.current.y, (x, y) => {
        if (y >= 0) drawCell(c, x, y, BLOCK, COLORS[key]);
      });
    }

    drawNext() {
      const c = this.nctx;
      const size = NEXT_SIZE * NEXT_BLOCK;
      c.fillStyle = '#0b1020';
      c.fillRect(0, 0, size, size);
      if (!this.nextKey) return;

      const m = SHAPES[this.nextKey];
      let minR = Infinity, maxR = -1, minC = Infinity, maxC = -1;
      m.forEach((row, r) => row.forEach((v, col) => {
        if (!v) return;
        minR = Math.min(minR, r); maxR = Math.max(maxR, r);
        minC = Math.min(minC, col); maxC = Math.max(maxC, col);
      }));
      const w = maxC - minC + 1;
      const h = maxR - minR + 1;
      const ox = Math.floor((NEXT_SIZE - w) / 2) - minC;
      const oy = Math.floor((NEXT_SIZE - h) / 2) - minR;

      forEachCell(m, ox, oy, (x, y) => {
        drawCell(c, x, y, NEXT_BLOCK, COLORS[this.nextKey]);
      });
    }

    draw() {
      this.drawBoard();
      this.drawCurrent();
      this.drawNext();
      this.els.wrap.classList.toggle('dead', !this.alive);
    }
  }

  // ---------- 게임 (두 플레이어 진행 관리) ----------
  class Game {
    constructor() {
      this.state = 'ready'; // 'ready' | 'playing' | 'paused' | 'over'
      this.lastTime = 0;
      this.players = [
        new Player('p1', {
          board: $('p1-board'), next: $('p1-next'), wrap: $('p1-wrap'),
        }, this),
        new Player('p2', {
          board: $('p2-board'), next: $('p2-next'), wrap: $('p2-wrap'),
        }, this),
      ];
      this.players[0].opponent = this.players[1];
      this.players[1].opponent = this.players[0];
    }

    sendGarbage(target, n) {
      target.pending += n;
      target.updateHud();
    }

    onTopOut(loser) {
      if (this.state !== 'playing') return;
      this.state = 'over';
      const winner = loser.opponent;
      const [p1, p2] = this.players;
      showOverlay(
        `${LABEL[winner.id]} 승리!`,
        `${LABEL.p1} ${p1.score}점 · ${LABEL.p2} ${p2.score}점`,
        '다시 시작'
      );
    }

    start() {
      this.state = 'playing';
      hideOverlay();
      this.players.forEach((p) => p.start());
    }

    togglePause() {
      if (this.state === 'playing') {
        this.state = 'paused';
        showOverlay('일시정지', 'P 또는 Esc, 혹은 버튼을 누르면 계속합니다', '계속하기');
      } else if (this.state === 'paused') {
        this.state = 'playing';
        hideOverlay();
      }
    }

    handleStart() {
      startBtn.blur();
      if (this.state === 'paused') {
        this.togglePause();
      } else {
        this.start();
      }
    }

    frame(time) {
      const delta = Math.min(time - this.lastTime, 100);
      this.lastTime = time;

      if (this.state === 'playing') {
        for (const p of this.players) {
          if (!p.alive) continue;
          p.dropCounter += delta;
          if (p.dropCounter > p.dropInterval()) {
            p.dropCounter = 0;
            p.gravity();
          }
          if (this.state !== 'playing') break;
        }
      }

      for (const p of this.players) p.draw();
      requestAnimationFrame((t) => this.frame(t));
    }
  }

  // ---------- 오버레이 ----------
  function showOverlay(title, text, label) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    startBtn.textContent = label;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  // ---------- 시작 ----------
  const game = new Game();

  // 캔버스 크기 설정
  game.players.forEach((p) => {
    p.els.board.width = COLS * BLOCK;
    p.els.board.height = ROWS * BLOCK;
    p.els.next.width = NEXT_SIZE * NEXT_BLOCK;
    p.els.next.height = NEXT_SIZE * NEXT_BLOCK;
  });

  // 키 → (플레이어, 동작) 매핑
  const bindings = new Map();
  for (const p of game.players) {
    for (const [action, code] of Object.entries(CONTROLS[p.id])) {
      bindings.set(code, { player: p, action });
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.code === 'KeyP' || e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) game.togglePause();
      return;
    }

    if (game.state !== 'playing') {
      // 게임 종료 후에는 Space로만 다시 시작 (2P의 Enter 오입력 방지)
      const allowed = game.state === 'over' ? e.code === 'Space' : (e.code === 'Space' || e.code === 'Enter');
      if (allowed && !e.repeat) {
        e.preventDefault();
        game.handleStart();
      }
      return;
    }

    const b = bindings.get(e.code);
    if (!b || !b.player.alive) return;
    if (e.repeat && !REPEATABLE.has(b.action)) return;

    e.preventDefault();
    b.player.act(b.action);
  });

  startBtn.addEventListener('click', () => game.handleStart());

  // 탭을 벗어나면 자동 일시정지
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.state === 'playing') game.togglePause();
  });

  showOverlay('TETRIS 2P', 'Space 또는 Enter로 시작하세요', '시작');
  game.players.forEach((p) => p.updateHud());
  requestAnimationFrame((t) => {
    game.lastTime = t;
    game.frame(t);
  });
})();
