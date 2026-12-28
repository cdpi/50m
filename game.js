'use strict';

const SIZE = 9;
const CENTER = 40; // ligne 4, colonne 4 (indexation à partir de 0)

function shuffled(values, random = Math.random) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function neighbours(index) {
  const row = Math.floor(index / SIZE);
  const col = index % SIZE;
  const result = [];
  if (col > 0) result.push({ index: index - 1, direction: 'left' });
  if (col < SIZE - 1) result.push({ index: index + 1, direction: 'right' });
  if (row > 0) result.push({ index: index - SIZE, direction: 'up' });
  if (row < SIZE - 1) result.push({ index: index + SIZE, direction: 'down' });
  return result;
}

/**
 * Renvoie le nombre de points gagnés si `value` est posé sur `index`,
 * ou null si le placement est interdit.
 * Règle : toucher au moins une tuile, plus petit à gauche/en haut,
 * plus grand à droite/en bas, uniquement pour les cases qui touchent.
 */
function placementPoints(board, value, index) {
  if (!Number.isInteger(index) || index < 0 || index >= SIZE * SIZE) return null;
  if (board[index]) return null;

  let touched = 0;
  for (const neighbour of neighbours(index)) {
    const cell = board[neighbour.index];
    if (!cell) continue;
    touched += 1;
    if ((neighbour.direction === 'left' || neighbour.direction === 'up') && cell.value >= value) {
      return null;
    }
    if ((neighbour.direction === 'right' || neighbour.direction === 'down') && cell.value <= value) {
      return null;
    }
  }
  return touched > 0 ? touched : null;
}

function validPlacements(board, value) {
  const result = [];
  for (let index = 0; index < SIZE * SIZE; index += 1) {
    const points = placementPoints(board, value, index);
    if (points !== null) result.push({ index, points });
  }
  return result;
}

class Game50 {
  constructor(random = Math.random) {
    this.random = random;
    this.reset(0);
  }

  reset(firstPlayer = 0) {
    const tiles = [];
    for (let value = 1; value <= 99; value += 1) {
      if (value !== 50) tiles.push(value);
    }
    this.pile = shuffled(tiles, this.random);
    this.board = Array(SIZE * SIZE).fill(null);
    this.board[CENTER] = { value: 50, owner: null };
    this.players = [0, 1].map(() => ({
      hand: [],
      capacity: 4,
      score: 0,
      finished: false,
    }));
    this.currentPlayer = firstPlayer;
    this.phase = 'playing'; // playing | discard | finished
    this.winner = null;
    this.history = [];
    this.lastMove = null;

    this.drawFor(0);
    this.drawFor(1);
    this.prepareTurn();
  }

  drawFor(playerIndex) {
    const player = this.players[playerIndex];
    while (player.hand.length < player.capacity && this.pile.length > 0) {
      player.hand.push(this.pile.pop());
    }
    player.hand.sort((a, b) => a - b);
  }

  playableTiles(playerIndex) {
    return this.players[playerIndex].hand.filter(
      (value) => validPlacements(this.board, value).length > 0,
    );
  }

  canEverPlay(playerIndex) {
    const player = this.players[playerIndex];
    if (player.finished || player.capacity <= 0) return false;
    if (player.hand.length === 0 && this.pile.length === 0) return false;
    return true;
  }

  prepareTurn() {
    // Avance jusqu'à un joueur qui peut agir, ou termine la partie.
    for (let guard = 0; guard < 10; guard += 1) {
      if (!this.canEverPlay(0) && !this.canEverPlay(1)) {
        this.finish();
        return;
      }

      const player = this.players[this.currentPlayer];
      if (!this.canEverPlay(this.currentPlayer)) {
        player.finished = true;
        this.currentPlayer = 1 - this.currentPlayer;
        continue;
      }

      if (player.hand.length === 0) {
        this.drawFor(this.currentPlayer);
        if (player.hand.length === 0) {
          player.finished = true;
          this.currentPlayer = 1 - this.currentPlayer;
          continue;
        }
        this.history.push({
          type: 'draw',
          player: this.currentPlayer,
          count: player.hand.length,
        });
      }

      this.phase = this.playableTiles(this.currentPlayer).length > 0 ? 'playing' : 'discard';
      return;
    }
    this.finish();
  }

  place(playerIndex, value, index) {
    if (this.phase === 'finished') throw new Error('La partie est terminée.');
    if (playerIndex !== this.currentPlayer) throw new Error("Ce n'est pas ton tour.");
    if (this.phase === 'discard') {
      throw new Error('Aucune tuile ne peut être posée : tu dois en défausser une.');
    }
    const player = this.players[playerIndex];
    const handIndex = player.hand.indexOf(value);
    if (handIndex === -1) throw new Error("Cette tuile n'est pas dans ta main.");

    const points = placementPoints(this.board, value, index);
    if (points === null) throw new Error('Placement interdit par les règles.');

    player.hand.splice(handIndex, 1);
    player.score += points;
    this.board[index] = { value, owner: playerIndex };
    this.lastMove = { player: playerIndex, value, index, points };
    this.history.push({ type: 'place', ...this.lastMove });

    this.currentPlayer = 1 - this.currentPlayer;
    this.prepareTurn();
    return this.lastMove;
  }

  discard(playerIndex, value) {
    if (this.phase === 'finished') throw new Error('La partie est terminée.');
    if (playerIndex !== this.currentPlayer) throw new Error("Ce n'est pas ton tour.");
    if (this.phase !== 'discard') {
      throw new Error('Tu peux encore poser une tuile, pas besoin de défausser.');
    }
    const player = this.players[playerIndex];
    const handIndex = player.hand.indexOf(value);
    if (handIndex === -1) throw new Error("Cette tuile n'est pas dans ta main.");

    player.hand.splice(handIndex, 1);
    player.capacity = Math.max(0, player.capacity - 1);
    if (player.capacity === 0) player.finished = true;
    this.lastMove = { player: playerIndex, value, index: null, points: 0, discarded: true };
    this.history.push({
      type: 'discard',
      player: playerIndex,
      value,
      capacity: player.capacity,
    });

    this.currentPlayer = 1 - this.currentPlayer;
    this.prepareTurn();
    return this.lastMove;
  }

  finish() {
    this.phase = 'finished';
    const [a, b] = this.players;
    this.winner = a.score === b.score ? null : (a.score > b.score ? 0 : 1);
  }

  publicStateFor(playerIndex) {
    const opponentIndex = 1 - playerIndex;
    const me = this.players[playerIndex];
    const opponent = this.players[opponentIndex];
    return {
      board: this.board,
      pileCount: this.pile.length,
      currentPlayer: this.currentPlayer,
      phase: this.phase,
      winner: this.winner,
      lastMove: this.lastMove,
      history: this.history.slice(-30),
      you: {
        index: playerIndex,
        hand: [...me.hand],
        capacity: me.capacity,
        score: me.score,
        finished: me.finished,
        playable: Object.fromEntries(
          me.hand.map((value) => [value, validPlacements(this.board, value)]),
        ),
      },
      opponent: {
        index: opponentIndex,
        handCount: opponent.hand.length,
        capacity: opponent.capacity,
        score: opponent.score,
        finished: opponent.finished,
      },
    };
  }
}

module.exports = { Game50, placementPoints, validPlacements, SIZE, CENTER };
