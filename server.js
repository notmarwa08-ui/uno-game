const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Game State ──────────────────────────────────────────────
const rooms = {}; // roomCode -> Room

const COLORS = ['red', 'green', 'blue', 'yellow'];
const SPECIAL_VALUES = ['skip', 'reverse', 'draw2'];
const WILD_VALUES = ['wild', 'wild_draw4'];

function createDeck() {
  const deck = [];
  for (const color of COLORS) {
    deck.push({ color, value: '0', id: uuidv4() });
    for (let i = 1; i <= 9; i++) {
      deck.push({ color, value: String(i), id: uuidv4() });
      deck.push({ color, value: String(i), id: uuidv4() });
    }
    for (const val of SPECIAL_VALUES) {
      deck.push({ color, value: val, id: uuidv4() });
      deck.push({ color, value: val, id: uuidv4() });
    }
  }
  for (const val of WILD_VALUES) {
    for (let i = 0; i < 4; i++) {
      deck.push({ color: 'wild', value: val, id: uuidv4() });
    }
  }
  return shuffle(deck);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function dealCards(deck, count) {
  return deck.splice(0, count);
}

function canPlay(card, topCard, currentColor) {
  if (card.value === 'wild' || card.value === 'wild_draw4') return true;
  if (card.color === currentColor) return true;
  if (card.value === topCard.value) return true;
  return false;
}

function createRoom(hostId, hostName) {
  const code = Math.random().toString(36).substring(2, 8).toUpperCase();
  rooms[code] = {
    code,
    host: hostId,
    players: [{ id: hostId, name: hostName, hand: [], calledUno: false }],
    deck: [],
    discardPile: [],
    currentColor: null,
    currentPlayerIndex: 0,
    direction: 1, // 1=clockwise, -1=counter
    started: false,
    pendingDraw: 0, // stacked draw2/draw4
    gameOver: false,
    winner: null
  };
  return code;
}

function getRoom(code) { return rooms[code]; }

function broadcastRoom(room) {
  for (const player of room.players) {
    const state = buildStateForPlayer(room, player.id);
    io.to(player.id).emit('gameState', state);
  }
}

function buildStateForPlayer(room, playerId) {
  return {
    code: room.code,
    started: room.started,
    gameOver: room.gameOver,
    winner: room.winner,
    currentColor: room.currentColor,
    currentPlayerIndex: room.currentPlayerIndex,
    direction: room.direction,
    pendingDraw: room.pendingDraw,
    topCard: room.discardPile[room.discardPile.length - 1] || null,
    deckCount: room.deck.length,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      cardCount: p.hand.length,
      calledUno: p.calledUno,
      isYou: p.id === playerId,
      hand: p.id === playerId ? p.hand : null
    })),
    isYourTurn: room.started && !room.gameOver &&
      room.players[room.currentPlayerIndex]?.id === playerId
  };
}

function nextTurn(room, skip = false) {
  const count = room.players.length;
  let steps = skip ? 2 : 1;
  room.currentPlayerIndex =
    ((room.currentPlayerIndex + room.direction * steps) % count + count) % count;
}

function refillDeckIfNeeded(room) {
  if (room.deck.length === 0) {
    const top = room.discardPile.pop();
    room.deck = shuffle(room.discardPile);
    room.discardPile = top ? [top] : [];
    room.players.forEach(p => io.to(p.id).emit('notification', '♻️ Deck reshuffled!'));
  }
}

function applyCardEffect(room, card, chosenColor) {
  const isStacking = room.pendingDraw > 0;

  switch (card.value) {
    case 'skip':
      nextTurn(room, true);
      return;
    case 'reverse':
      room.direction *= -1;
      if (room.players.length === 2) {
        nextTurn(room, true);
        return;
      }
      break;
    case 'draw2':
      room.pendingDraw += 2;
      nextTurn(room);
      // Force next player to draw
      {
        const nextP = room.players[room.currentPlayerIndex];
        // Check if they can stack (they have a draw2)
        const canStack = nextP.hand.some(c => c.value === 'draw2');
        if (!canStack) {
          refillDeckIfNeeded(room);
          nextP.hand.push(...dealCards(room.deck, room.pendingDraw));
          io.to(nextP.id).emit('notification', `😱 You drew ${room.pendingDraw} cards!`);
          room.pendingDraw = 0;
          nextTurn(room);
        }
      }
      return;
    case 'wild':
      room.currentColor = chosenColor || COLORS[0];
      break;
    case 'wild_draw4':
      room.currentColor = chosenColor || COLORS[0];
      room.pendingDraw += 4;
      nextTurn(room);
      {
        const nextP = room.players[room.currentPlayerIndex];
        const canStack = nextP.hand.some(c => c.value === 'wild_draw4');
        if (!canStack) {
          refillDeckIfNeeded(room);
          nextP.hand.push(...dealCards(room.deck, room.pendingDraw));
          io.to(nextP.id).emit('notification', `😱 You drew ${room.pendingDraw} cards!`);
          room.pendingDraw = 0;
          nextTurn(room);
        }
      }
      return;
  }
  nextTurn(room);
}

// ── Socket Events ────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  socket.on('createRoom', ({ name }) => {
    const code = createRoom(socket.id, name);
    socket.join(code);
    socket.emit('roomCreated', { code });
    broadcastRoom(rooms[code]);
  });

  socket.on('joinRoom', ({ code, name }) => {
    const room = getRoom(code);
    if (!room) return socket.emit('error', 'Room not found');
    if (room.started) return socket.emit('error', 'Game already started');
    if (room.players.length >= 6) return socket.emit('error', 'Room is full (max 6)');
    if (room.players.find(p => p.id === socket.id)) return;

    room.players.push({ id: socket.id, name, hand: [], calledUno: false });
    socket.join(code);
    socket.emit('roomJoined', { code });
    broadcastRoom(room);
    io.to(code).emit('notification', `🎉 ${name} joined the room!`);
  });

  socket.on('startGame', ({ code }) => {
    const room = getRoom(code);
    if (!room || room.host !== socket.id) return socket.emit('error', 'Not host');
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players');
    if (room.started) return;

    room.deck = createDeck();
    room.players.forEach(p => { p.hand = dealCards(room.deck, 7); });

    // Find first non-wild card for discard pile
    let startCard;
    do {
      startCard = room.deck.shift();
    } while (startCard.color === 'wild');
    room.discardPile = [startCard];
    room.currentColor = startCard.color;
    room.started = true;
    room.currentPlayerIndex = 0;

    broadcastRoom(room);
  });

  socket.on('playCard', ({ code, cardId, chosenColor }) => {
    const room = getRoom(code);
    if (!room || !room.started || room.gameOver) return;
    const currentPlayer = room.players[room.currentPlayerIndex];
    if (currentPlayer.id !== socket.id) return socket.emit('error', 'Not your turn');

    const cardIndex = currentPlayer.hand.findIndex(c => c.id === cardId);
    if (cardIndex === -1) return socket.emit('error', 'Card not in hand');

    const card = currentPlayer.hand[cardIndex];
    const topCard = room.discardPile[room.discardPile.length - 1];

    // Stacking check
    if (room.pendingDraw > 0) {
      const isDrawCard = card.value === 'draw2' || card.value === 'wild_draw4';
      if (!isDrawCard) return socket.emit('error', 'Must play a draw card to stack or draw');
    } else {
      if (!canPlay(card, topCard, room.currentColor)) {
        return socket.emit('error', 'Card not playable');
      }
    }

    currentPlayer.hand.splice(cardIndex, 1);
    currentPlayer.calledUno = false;
    room.discardPile.push(card);

    if (card.color !== 'wild') room.currentColor = card.color;
    if (chosenColor) room.currentColor = chosenColor;

    // Win check
    if (currentPlayer.hand.length === 0) {
      room.gameOver = true;
      room.winner = currentPlayer.name;
      broadcastRoom(room);
      return;
    }

    // UNO check (forgot to call)
    if (currentPlayer.hand.length === 1 && !currentPlayer.calledUno) {
      // Auto-penalty not applied here — client triggers UNO button logic
    }

    applyCardEffect(room, card, chosenColor);
    broadcastRoom(room);
  });

  socket.on('drawCard', ({ code }) => {
    const room = getRoom(code);
    if (!room || !room.started || room.gameOver) return;
    const currentPlayer = room.players[room.currentPlayerIndex];
    if (currentPlayer.id !== socket.id) return socket.emit('error', 'Not your turn');

    if (room.pendingDraw > 0) {
      refillDeckIfNeeded(room);
      currentPlayer.hand.push(...dealCards(room.deck, room.pendingDraw));
      io.to(socket.id).emit('notification', `😱 You drew ${room.pendingDraw} cards!`);
      room.pendingDraw = 0;
    } else {
      refillDeckIfNeeded(room);
      if (room.deck.length === 0) return socket.emit('error', 'Deck empty');
      const drawn = room.deck.shift();
      currentPlayer.hand.push(drawn);

      const topCard = room.discardPile[room.discardPile.length - 1];
      if (!canPlay(drawn, topCard, room.currentColor)) {
        socket.emit('notification', '😔 Drawn card is not playable — turn skipped');
        nextTurn(room);
      } else {
        socket.emit('notification', '✅ Drawn card is playable! You may play it or keep it.');
        socket.emit('drawnCard', { card: drawn });
      }
    }

    broadcastRoom(room);
  });

  socket.on('callUno', ({ code }) => {
    const room = getRoom(code);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    if (player.hand.length === 1) {
      player.calledUno = true;
      io.to(code).emit('notification', `🔴 ${player.name} called UNO!`);
      broadcastRoom(room);
    }
  });

  socket.on('catchUno', ({ code, targetId }) => {
    const room = getRoom(code);
    if (!room) return;
    const target = room.players.find(p => p.id === targetId);
    if (!target) return;
    if (target.hand.length === 1 && !target.calledUno) {
      refillDeckIfNeeded(room);
      target.hand.push(...dealCards(room.deck, 2));
      io.to(code).emit('notification', `😬 ${target.name} forgot UNO and drew 2 cards!`);
      broadcastRoom(room);
    }
  });

  socket.on('restartGame', ({ code }) => {
    const room = getRoom(code);
    if (!room || room.host !== socket.id) return;
    room.deck = createDeck();
    room.discardPile = [];
    room.currentColor = null;
    room.currentPlayerIndex = 0;
    room.direction = 1;
    room.pendingDraw = 0;
    room.gameOver = false;
    room.winner = null;
    room.players.forEach(p => { p.hand = dealCards(room.deck, 7); p.calledUno = false; });

    let startCard;
    do { startCard = room.deck.shift(); } while (startCard.color === 'wild');
    room.discardPile = [startCard];
    room.currentColor = startCard.color;

    broadcastRoom(room);
  });

  socket.on('disconnect', () => {
    for (const code in rooms) {
      const room = rooms[code];
      const idx = room.players.findIndex(p => p.id === socket.id);
      if (idx !== -1) {
        const name = room.players[idx].name;
        room.players.splice(idx, 1);
        if (room.players.length === 0) {
          delete rooms[code];
        } else {
          if (room.host === socket.id) room.host = room.players[0].id;
          if (room.currentPlayerIndex >= room.players.length) room.currentPlayerIndex = 0;
          io.to(code).emit('notification', `👋 ${name} left the game`);
          broadcastRoom(room);
        }
        break;
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🃏 UNO server running on http://localhost:${PORT}`));
