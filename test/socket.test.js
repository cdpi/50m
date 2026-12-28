'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connectClient } = require('socket.io-client');
const { server, io } = require('../server');

function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function nextState(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('État attendu non reçu')), 5000);
    const handler = (state) => {
      if (predicate(state)) {
        clearTimeout(timeout);
        socket.off('state', handler);
        resolve(state);
      }
    };
    socket.on('state', handler);
  });
}

test('deux clients peuvent créer, rejoindre et jouer un coup', async (t) => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;
  const alice = connectClient(url, { transports: ['websocket'] });
  const bob = connectClient(url, { transports: ['websocket'] });
  t.after(async () => {
    alice.close();
    bob.close();
    io.close();
    await new Promise((resolve) => server.close(resolve));
  });

  await Promise.all([
    new Promise((resolve) => alice.on('connect', resolve)),
    new Promise((resolve) => bob.on('connect', resolve)),
  ]);

  const created = await emit(alice, 'createRoom', { name: 'Alice' });
  assert.equal(created.ok, true);
  assert.match(created.code, /^[A-Z2-9]{6}$/);

  const aliceStarted = nextState(alice, (state) => state.started);
  const bobStarted = nextState(bob, (state) => state.started);
  const joined = await emit(bob, 'joinRoom', { code: created.code, name: 'Bob' });
  assert.equal(joined.ok, true);

  const [aliceState, bobState] = await Promise.all([aliceStarted, bobStarted]);
  assert.equal(aliceState.game.you.hand.length, 4);
  assert.equal(bobState.game.you.hand.length, 4);
  assert.equal(aliceState.game.pileCount, 90);
  // Les mains adverses ne sont jamais envoyées.
  assert.equal(aliceState.game.opponent.hand, undefined);
  assert.equal(bobState.game.opponent.hand, undefined);

  // Alice commence : elle pose son meilleur coup possible, ou défausse si bloquée.
  const game = aliceState.game;
  if (game.phase === 'discard') {
    const response = await emit(alice, 'discard', { value: game.you.hand[0] });
    assert.equal(response.ok, true);
  } else {
    let best = null;
    for (const value of game.you.hand) {
      for (const placement of game.you.playable[value]) {
        if (!best || placement.points > best.points) best = { value, ...placement };
      }
    }
    assert.ok(best);
    const bobNext = nextState(bob, (state) => state.game.currentPlayer === 1);
    const response = await emit(alice, 'place', { value: best.value, index: best.index });
    assert.equal(response.ok, true);
    const bobAfter = await bobNext;
    assert.equal(bobAfter.game.board[best.index].value, best.value);
    assert.equal(bobAfter.game.opponent.score, best.points);
  }
});
