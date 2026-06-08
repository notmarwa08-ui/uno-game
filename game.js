// ── Socket ──────────────────────────────────────────────────
const socket = io();

// ── State ────────────────────────────────────────────────────
let myName = '';
let myRoom = '';
let gameState = null;
let pendingWildCard = null; // cardId waiting for color pick
let isHost = false;

// ── Sound Engine (Web Audio API) ─────────────────────────────
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let ctx = null;

function getAudioCtx() {
  if (!ctx) ctx = new AudioCtx();
  return ctx;
}

function playTone(freq, type, duration, vol = 0.18, delay = 0) {
  try {
    const a = getAudioCtx();
    const o = a.createOscillator();
    const g = a.createGain();
    o.connect(g); g.connect(a.destination);
    o.type = type;
    o.frequency.setValueAtTime(freq, a.currentTime + delay);
    g.gain.setValueAtTime(vol, a.currentTime + delay);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + delay + duration);
    o.start(a.currentTime + delay);
    o.stop(a.currentTime + delay + duration + 0.05);
  } catch(e) {}
}

const SFX = {
  card: () => { playTone(520, 'sine', 0.08, 0.2); playTone(680, 'sine', 0.06, 0.15, 0.05); },
  draw: () => { playTone(300, 'sawtooth', 0.12, 0.12); },
  wild: () => {
    [440,550,660,880].forEach((f, i) => playTone(f, 'sine', 0.18, 0.15, i * 0.07));
  },
  skip: () => { playTone(440, 'square', 0.08); playTone(330, 'square', 0.1, 0.15, 0.1); },
  reverse: () => {
    playTone(550, 'sine', 0.1); playTone(440, 'sine', 0.1, 0.15, 0.1);
    playTone(550, 'sine', 0.1, 0.15, 0.2);
  },
  uno: () => {
    [880, 1100, 1320].forEach((f, i) => playTone(f, 'sine', 0.25, 0.2, i * 0.08));
  },
  win: () => {
    const melody = [523, 659, 784, 1047, 784, 1047];
    melody.forEach((f, i) => playTone(f, 'sine', 0.3, 0.18, i * 0.12));
  },
  error: () => { playTone(200, 'sawtooth', 0.15, 0.2); },
  join: () => { playTone(660, 'sine', 0.15); playTone(880, 'sine', 0.15, 0.15, 0.12); },
  yourTurn: () => {
    playTone(660, 'sine', 0.18, 0.18);
    playTone(880, 'sine', 0.2, 0.2, 0.15);
  }
};

// ── Helpers ───────────────────────────────────────────────────
const $ = id => document.getElementById(id);

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
}

let toastTimer = null;
function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

// ── Card rendering ────────────────────────────────────────────
const SYMBOLS = {
  skip: '🚫', reverse: '🔄', draw2: '+2',
  wild: '🌈', wild_draw4: '+4', '0': '0',
};
function cardSymbol(card) {
  return SYMBOLS[card.value] ?? card.value;
}

function createCardEl(card, clickable = false, playable = false) {
  const el = document.createElement('div');
  el.className = `card ${card.color}${clickable ? ' hand-card' : ''}`;
  if (clickable && playable)  el.classList.add('playable');
  if (clickable && !playable) el.classList.add('not-playable');

  const sym = cardSymbol(card);
  el.innerHTML = `
    <span class="card-corner tl">${sym}</span>
    <span class="card-symbol">${sym}</span>
    <span class="card-corner br">${sym}</span>
  `;

  if (clickable && playable) {
    el.addEventListener('click', () => onPlayCard(card));
  }
  el.style.animationDelay = `${Math.random() * 0.15}s`;
  return el;
}

// ── Avatar colors ─────────────────────────────────────────────
const AV_COLORS = ['#e74c3c','#3498db','#27ae60','#f39c12','#9b59b6','#1abc9c'];
function avatarColor(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % AV_COLORS.length;
  return AV_COLORS[h];
}
function avatarInitial(name) { return (name[0] || '?').toUpperCase(); }

// ── Lobby ─────────────────────────────────────────────────────
function createRoom() {
  const name = $('input-name').value.trim();
  if (!name) { showLobbyError('Enter your name first!'); return; }
  myName = name;
  socket.emit('createRoom', { name });
}

function joinRoom() {
  const name = $('input-name').value.trim();
  const code = $('input-code').value.trim().toUpperCase();
  if (!name) { showLobbyError('Enter your name first!'); return; }
  if (!code) { showLobbyError('Enter a room code!'); return; }
  myName = name;
  socket.emit('joinRoom', { code, name });
}

function showLobbyError(msg) {
  $('lobby-error').textContent = msg;
  setTimeout(() => $('lobby-error').textContent = '', 3000);
}

// Enter key support in lobby
$('input-name').addEventListener('keydown', e => { if (e.key === 'Enter') $('input-code').value ? joinRoom() : null; });
$('input-code').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(); });

// ── Waiting room ──────────────────────────────────────────────
function copyCode() {
  navigator.clipboard.writeText($('room-code-text').textContent)
    .then(() => showToast('📋 Room code copied!'));
}

function startGame() {
  socket.emit('startGame', { code: myRoom });
}

function renderWaitingPlayers(players) {
  const wrap = $('waiting-players');
  wrap.innerHTML = '';
  players.forEach(p => {
    const d = document.createElement('div');
    d.className = 'waiting-player';
    d.innerHTML = `
      <div class="avatar" style="background:${avatarColor(p.name)}">${avatarInitial(p.name)}</div>
      <span class="pname">${escHtml(p.name)}${p.isYou ? ' (You)' : ''}</span>
      ${gameState?.players[0]?.id === p.id ? '<span class="host-badge">HOST</span>' : ''}
    `;
    wrap.appendChild(d);
    SFX.join();
  });
}

// ── Game ──────────────────────────────────────────────────────
let prevTurnPlayerId = null;

function renderGame(state) {
  const me = state.players.find(p => p.isYou);
  const opponents = state.players.filter(p => !p.isYou);

  // Turn SFX
  if (state.isYourTurn && prevTurnPlayerId !== socket.id) {
    SFX.yourTurn();
  }
  prevTurnPlayerId = state.players[state.currentPlayerIndex]?.id;

  // Pending draw banner
  const pdb = $('pending-draw-banner');
  if (state.pendingDraw > 0) {
    $('pending-draw-text').textContent = `⚠️ Stack or draw ${state.pendingDraw} cards!`;
    pdb.classList.remove('hidden');
  } else {
    pdb.classList.add('hidden');
  }

  // Turn banner
  const tb = $('turn-banner');
  if (state.isYourTurn) {
    tb.textContent = '⚡ Your Turn!';
    tb.classList.add('my-turn');
  } else {
    const cp = state.players[state.currentPlayerIndex];
    tb.textContent = `${cp?.name || '?'}'s turn`;
    tb.classList.remove('my-turn');
  }

  // Direction indicator in banner
  const dirEmoji = state.direction === 1 ? '🔃' : '🔄';
  tb.textContent += ` ${dirEmoji}`;

  // Deck count
  $('deck-count').textContent = state.deckCount;

  // Discard top card
  const discardEl = $('discard-top');
  if (state.topCard) {
    const displayCard = { ...state.topCard, color: state.currentColor || state.topCard.color };
    discardEl.className = `pile-inner card ${displayCard.color} discard-enter`;
    discardEl.innerHTML = `<span class="card-symbol">${cardSymbol(state.topCard)}</span>`;
    // re-trigger animation
    void discardEl.offsetWidth;
  }

  // Opponents bar
  const oppBar = $('opponents-bar');
  oppBar.innerHTML = '';
  opponents.forEach(p => {
    const isCurrentTurn = state.players[state.currentPlayerIndex]?.id === p.id;
    const chip = document.createElement('div');
    chip.className = `opponent-chip${isCurrentTurn ? ' is-turn' : ''}`;
    chip.innerHTML = `
      <div class="avatar" style="background:${avatarColor(p.name)};width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:900">
        ${avatarInitial(p.name)}
      </div>
      <span class="oname">${escHtml(p.name)}</span>
      <span class="ocount">🃏 ${p.cardCount}</span>
      ${p.calledUno ? '<span class="uno-badge">UNO</span>' : ''}
      ${p.cardCount === 1 && !p.calledUno && state.isYourTurn
        ? `<button class="catch-btn" onclick="catchUno('${p.id}')">Catch!</button>` : ''}
    `;
    oppBar.appendChild(chip);
  });

  // My hand
  if (me?.hand) {
    const handEl = $('my-hand');
    handEl.innerHTML = '';
    me.hand.forEach(card => {
      const playable = state.isYourTurn && isCardPlayable(card, state);
      handEl.appendChild(createCardEl(card, true, playable));
    });

    // My name badge
    $('my-name-badge').textContent = `${me.name} — ${me.hand.length} card${me.hand.length !== 1 ? 's' : ''}`;

    // UNO button
    $('btn-uno').classList.toggle('hidden', me.hand.length !== 1);
  }
}

function isCardPlayable(card, state) {
  if (state.pendingDraw > 0) {
    if (state.pendingDraw > 0 && state.topCard?.value === 'draw2') {
      return card.value === 'draw2';
    }
    if (state.pendingDraw > 0 && state.topCard?.value === 'wild_draw4') {
      return card.value === 'wild_draw4';
    }
    return false;
  }
  if (card.value === 'wild' || card.value === 'wild_draw4') return true;
  if (card.color === state.currentColor) return true;
  if (card.value === state.topCard?.value) return true;
  return false;
}

// ── Card click ────────────────────────────────────────────────
function onPlayCard(card) {
  if (!gameState?.isYourTurn) return;
  if (!isCardPlayable(card, gameState)) { SFX.error(); showToast('❌ That card is not playable right now!'); return; }

  SFX.card();
  if (card.value === 'wild' || card.value === 'wild_draw4') {
    pendingWildCard = card.id;
    $('modal-color').classList.remove('hidden');
  } else {
    socket.emit('playCard', { code: myRoom, cardId: card.id });
    if (card.value === 'skip')    SFX.skip();
    if (card.value === 'reverse') SFX.reverse();
    if (card.value === 'draw2')   SFX.draw();
  }
}

function pickColor(color) {
  $('modal-color').classList.add('hidden');
  if (!pendingWildCard) return;
  SFX.wild();
  socket.emit('playCard', { code: myRoom, cardId: pendingWildCard, chosenColor: color });
  pendingWildCard = null;
}

function drawCard() {
  if (!gameState?.isYourTurn) { showToast('⏳ It is not your turn!'); return; }
  SFX.draw();
  socket.emit('drawCard', { code: myRoom });
}

function callUno() {
  SFX.uno();
  socket.emit('callUno', { code: myRoom });
}

function catchUno(targetId) {
  socket.emit('catchUno', { code: myRoom, targetId });
}

function restartGame() {
  $('modal-win').classList.add('hidden');
  socket.emit('restartGame', { code: myRoom });
}

function goLobby() {
  $('modal-win').classList.add('hidden');
  showScreen('screen-lobby');
  myRoom = '';
  gameState = null;
}

// ── Utilities ─────────────────────────────────────────────────
function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── Socket events ─────────────────────────────────────────────
socket.on('roomCreated', ({ code }) => {
  myRoom = code;
  isHost = true;
  $('room-code-text').textContent = code;
  showScreen('screen-waiting');
  $('btn-start').classList.remove('hidden');
  $('waiting-hint').classList.add('hidden');
});

socket.on('roomJoined', ({ code }) => {
  myRoom = code;
  isHost = false;
  $('room-code-text').textContent = code;
  showScreen('screen-waiting');
  $('btn-start').classList.add('hidden');
  $('waiting-hint').classList.remove('hidden');
});

socket.on('gameState', (state) => {
  const wasStarted = gameState?.started;
  gameState = state;

  if (!state.started) {
    // Still in waiting room
    renderWaitingPlayers(state.players);
    return;
  }

  if (!wasStarted && state.started) {
    showScreen('screen-game');
  }

  if (state.gameOver) {
    SFX.win();
    $('win-title').textContent = state.winner === gameState.players.find(p=>p.isYou)?.name
      ? '🎉 You Win!' : `🏆 ${escHtml(state.winner)} Wins!`;
    $('win-subtitle').textContent = `${escHtml(state.winner)} played all their cards!`;
    $('btn-restart').classList.toggle('hidden', !isHost);
    $('modal-win').classList.remove('hidden');
    return;
  }

  renderGame(state);
});

socket.on('drawnCard', ({ card }) => {
  showToast(`🃏 You drew: ${cardSymbol(card)} (${card.color})`);
});

socket.on('notification', (msg) => {
  showToast(msg);
});

socket.on('error', (msg) => {
  SFX.error();
  showToast(`⚠️ ${msg}`);
});

socket.on('connect_error', () => {
  showToast('🔌 Connection error — is the server running?');
});
