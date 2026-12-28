'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const http = require('node:http');
const { Server } = require('socket.io');
const { Game50 } = require('./game');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
  maxHttpBufferSize: 16 * 1024,
});

app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
}));
app.get('/healthz', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

const rooms = new Map();
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function cleanName(name, fallback) {
  const cleaned = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  return cleaned || fallback;
}

function createRoom(hostName) {
  const code = makeCode();
  const room = {
    code,
    game: null,
    firstPlayer: 0,
    rematchVotes: new Set(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    players: [
      {
        name: cleanName(hostName, 'Joueur 1'),
        token: crypto.randomUUID(),
        socketId: null,
        connected: false,
      },
      null,
    ],
  };
  rooms.set(code, room);
  return room;
}

function roomStateFor(room, playerIndex) {
  return {
    code: room.code,
    started: Boolean(room.game),
    you: {
      index: playerIndex,
      name: room.players[playerIndex].name,
      connected: room.players[playerIndex].connected,
    },
    opponent: room.players[1 - playerIndex]
      ? {
          index: 1 - playerIndex,
          name: room.players[1 - playerIndex].name,
          connected: room.players[1 - playerIndex].connected,
        }
      : null,
    rematchVotes: [...room.rematchVotes],
    game: room.game ? room.game.publicStateFor(playerIndex) : null,
  };
}

function emitRoom(room) {
  room.updatedAt = Date.now();
  room.players.forEach((player, index) => {
    if (player?.socketId) {
      io.to(player.socketId).emit('state', roomStateFor(room, index));
    }
  });
}

function attachSocket(socket, room, playerIndex) {
  const player = room.players[playerIndex];
  if (player.socketId && player.socketId !== socket.id) {
    io.to(player.socketId).emit('replaced');
  }
  player.socketId = socket.id;
  player.connected = true;
  socket.data.roomCode = room.code;
  socket.data.playerIndex = playerIndex;
  socket.join(room.code);
  emitRoom(room);
}

function getAttachedRoom(socket) {
  const room = rooms.get(socket.data.roomCode);
  if (!room) throw new Error('Partie introuvable ou expirée.');
  return { room, playerIndex: socket.data.playerIndex };
}

function startGame(room) {
  room.game = new Game50();
  room.game.reset(room.firstPlayer);
  room.rematchVotes.clear();
  emitRoom(room);
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name } = {}, callback) => {
    try {
      const room = createRoom(name);
      attachSocket(socket, room, 0);
      callback?.({ ok: true, code: room.code, token: room.players[0].token, playerIndex: 0 });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('joinRoom', ({ code, name, token } = {}, callback) => {
    try {
      const normalizedCode = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalizedCode);
      if (!room) throw new Error('Code de partie introuvable.');

      // Reconnexion d'un joueur déjà inscrit dans la partie.
      const existingIndex = room.players.findIndex((player) => player && token && player.token === token);
      if (existingIndex !== -1) {
        if (name) room.players[existingIndex].name = cleanName(name, room.players[existingIndex].name);
        attachSocket(socket, room, existingIndex);
        callback?.({ ok: true, code: room.code, token, playerIndex: existingIndex, resumed: true });
        return;
      }

      if (room.players[1]) throw new Error('Cette partie a déjà deux joueurs.');
      room.players[1] = {
        name: cleanName(name, 'Joueur 2'),
        token: crypto.randomUUID(),
        socketId: null,
        connected: false,
      };
      attachSocket(socket, room, 1);
      callback?.({ ok: true, code: room.code, token: room.players[1].token, playerIndex: 1 });
      startGame(room);
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('place', ({ value, index } = {}, callback) => {
    try {
      const { room, playerIndex } = getAttachedRoom(socket);
      if (!room.game) throw new Error("La partie n'a pas encore commencé.");
      room.game.place(playerIndex, Number(value), Number(index));
      emitRoom(room);
      callback?.({ ok: true });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('discard', ({ value } = {}, callback) => {
    try {
      const { room, playerIndex } = getAttachedRoom(socket);
      if (!room.game) throw new Error("La partie n'a pas encore commencé.");
      room.game.discard(playerIndex, Number(value));
      emitRoom(room);
      callback?.({ ok: true });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('rematch', (_payload, callback) => {
    try {
      const { room, playerIndex } = getAttachedRoom(socket);
      if (!room.game || room.game.phase !== 'finished') {
        throw new Error("La revanche sera possible à la fin de la partie.");
      }
      room.rematchVotes.add(playerIndex);
      if (room.rematchVotes.size === 2) {
        room.firstPlayer = 1 - room.firstPlayer;
        startGame(room);
      } else {
        emitRoom(room);
      }
      callback?.({ ok: true });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const player = room.players[socket.data.playerIndex];
    if (player && player.socketId === socket.id) {
      player.connected = false;
      player.socketId = null;
      emitRoom(room);
    }
  });
});

// Nettoyage des parties abandonnées.
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyoneConnected = room.players.some((player) => player?.connected);
    if (!anyoneConnected && now - room.updatedAt > ROOM_TTL_MS) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

const port = Number(process.env.PORT || 3000);
if (require.main === module) {
  server.listen(port, '0.0.0.0', () => {
    console.log(`Jeu 50 multijoueur : http://localhost:${port}`);
  });
}

module.exports = { app, server, io, rooms };
