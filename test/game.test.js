'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Game50, placementPoints } = require('../game');

test('le 50 est au centre et la pioche contient 98 tuiles au départ', () => {
  const game = new Game50(() => 0.42);
  assert.equal(game.board[40].value, 50);
  assert.equal(game.pile.length, 90); // 98 - 4 - 4 distribuées
  assert.equal(game.players[0].hand.length, 4);
  assert.equal(game.players[1].hand.length, 4);
  const all = [...game.pile, ...game.players[0].hand, ...game.players[1].hand];
  assert.equal(new Set(all).size, 98);
  assert.ok(!all.includes(50));
});

test("l'ordre ne s'applique qu'aux cases qui touchent", () => {
  const board = Array(81).fill(null);
  board[40] = { value: 50, owner: null };
  assert.equal(placementPoints(board, 30, 31), 1); // au-dessus du 50
  assert.equal(placementPoints(board, 70, 31), null); // 70 au-dessus de 50 interdit
  assert.equal(placementPoints(board, 70, 49), 1); // en dessous du 50
  assert.equal(placementPoints(board, 30, 49), null);
  assert.equal(placementPoints(board, 30, 0), null); // ne touche rien
});

test('une partie complète simulée se termine avec des scores cohérents', () => {
  let seed = 123456789;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const game = new Game50(random);
  let guard = 0;
  while (game.phase !== 'finished' && guard < 1000) {
    guard += 1;
    const player = game.currentPlayer;
    if (game.phase === 'discard') {
      game.discard(player, game.players[player].hand[0]);
    } else {
      let best = null;
      for (const value of game.players[player].hand) {
        const state = game.publicStateFor(player);
        for (const placement of state.you.playable[value]) {
          if (!best || placement.points > best.points) best = { value, ...placement };
        }
      }
      assert.ok(best, 'un coup doit exister hors phase de défausse');
      game.place(player, best.value, best.index);
    }
  }
  assert.equal(game.phase, 'finished');
  const placed = game.board.filter(Boolean).length;
  assert.ok(placed > 10 && placed <= 81);
  const historyPoints = game.history
    .filter((entry) => entry.type === 'place')
    .reduce((sum, entry) => sum + entry.points, 0);
  assert.equal(game.players[0].score + game.players[1].score, historyPoints);
});
