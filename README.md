# 🃏 UNO Online — Multiplayer Browser Game

A real-time online UNO game built with Node.js, Express, and Socket.IO.

---

## 📁 Folder Structure

```
uno-game/
├── server.js          ← Express + Socket.IO backend
├── package.json
├── public/
│   ├── index.html     ← Game UI
│   ├── style.css      ← All styles
│   └── game.js        ← Client logic & socket events
└── README.md
```

---

## 🚀 How to Run Locally

### Prerequisites
- **Node.js v16+** — [Download here](https://nodejs.org)

### Steps

```bash
# 1. Enter the project folder
cd uno-game

# 2. Install dependencies
npm install

# 3. Start the server
npm start
```

Then open **http://localhost:3000** in your browser.

> For auto-reload during development:
> ```bash
> npm run dev   # requires nodemon (installed as devDependency)
> ```

---

## 🎮 How to Play with a Friend

1. **Player 1** opens http://localhost:3000, enters their name, clicks **Create Room**
2. Share the **6-character room code** with your friend
3. **Player 2** opens the same URL (must be on same network, or you expose the port), enters their name, pastes the code, clicks **Join**
4. **Player 1** (host) clicks **▶ Start Game**
5. Play UNO!

> **Playing over the internet?** Use a tunneling tool like [ngrok](https://ngrok.com):
> ```bash
> ngrok http 3000
> ```
> Share the generated HTTPS URL with your friend.

---

## 🃏 UNO Rules Implemented

| Feature | Implemented |
|---|---|
| Number cards (0–9) | ✅ |
| Skip | ✅ |
| Reverse (+ 2-player flip) | ✅ |
| Draw Two | ✅ with stacking |
| Wild | ✅ with color picker |
| Wild Draw Four | ✅ with stacking |
| UNO button | ✅ |
| Catch UNO (penalty) | ✅ |
| Draw card if unplayable | ✅ |
| Deck reshuffle from discard | ✅ |
| Win detection | ✅ |
| Game restart | ✅ |
| 2–6 players | ✅ |

---

## 🔧 Customization

- **Port**: Set `PORT` env variable: `PORT=8080 npm start`
- **Max players**: Edit `room.players.length >= 6` in `server.js`
- **Cards per deal**: Edit `dealCards(room.deck, 7)` in `server.js`
