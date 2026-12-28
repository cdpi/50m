'use strict';

const socket = io();
const $ = (selector) => document.querySelector(selector);

const elements = {
  connection: $('#connection'),
  lobby: $('#lobby'),
  gamePanel: $('#gamePanel'),
  playerName: $('#playerName'),
  roomCodeInput: $('#roomCodeInput'),
  createButton: $('#createButton'),
  joinButton: $('#joinButton'),
  roomCode: $('#roomCode'),
  copyLinkButton: $('#copyLinkButton'),
  players: $('#players'),
  status: $('#status'),
  pileCount: $('#pileCount'),
  board: $('#board'),
  hand: $('#hand'),
  handHint: $('#handHint'),
  history: $('#history'),
  rematchButton: $('#rematchButton'),
  leaveButton: $('#leaveButton'),
  toast: $('#toast'),
};

let state = null;
let selectedTile = null;
let toastTimer = null;

elements.playerName.value = localStorage.getItem('jeu50:name') || '';
const params = new URLSearchParams(location.search);
if (params.get('room')) elements.roomCodeInput.value = params.get('room').toUpperCase();

function toast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 3200);
}

function saveSession(code, token) {
  localStorage.setItem('jeu50:name', elements.playerName.value.trim());
  localStorage.setItem(`jeu50:token:${code}`, token);
  history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(code)}`);
}

function emitWithAck(event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function createRoom() {
  elements.createButton.disabled = true;
  const response = await emitWithAck('createRoom', { name: elements.playerName.value });
  elements.createButton.disabled = false;
  if (!response?.ok) return toast(response?.error || 'Impossible de créer la partie.');
  saveSession(response.code, response.token);
  toast(`Partie créée : ${response.code}`);
}

async function joinRoom() {
  const code = elements.roomCodeInput.value.trim().toUpperCase();
  if (!code) return toast('Entre le code de la partie.');
  elements.joinButton.disabled = true;
  const response = await emitWithAck('joinRoom', {
    code,
    name: elements.playerName.value,
    token: localStorage.getItem(`jeu50:token:${code}`) || undefined,
  });
  elements.joinButton.disabled = false;
  if (!response?.ok) return toast(response?.error || 'Impossible de rejoindre la partie.');
  saveSession(response.code, response.token);
  toast(response.resumed ? 'Partie retrouvée.' : 'Partie rejointe, bonne chance !');
}

function playerName(index) {
  if (!state) return `Joueur ${index + 1}`;
  if (index === state.you.index) return state.you.name;
  return state.opponent?.name || `Joueur ${index + 1}`;
}

function statusText() {
  if (!state?.started) return "En attente de l'autre joueur. Envoie-lui le code ou le lien d'invitation.";
  const game = state.game;
  if (game.phase === 'finished') {
    if (game.winner === null) return `Match nul, ${game.you.score} à ${game.opponent.score}.`;
    return game.winner === state.you.index
      ? `Tu gagnes ${game.you.score} à ${game.opponent.score} !`
      : `${playerName(game.winner)} gagne ${game.opponent.score} à ${game.you.score}.`;
  }
  if (game.currentPlayer !== state.you.index) {
    return `Au tour de ${playerName(game.currentPlayer)}…`;
  }
  if (game.phase === 'discard') {
    return 'Aucune de tes tuiles ne peut être posée. Choisis-en une à défausser : ta main maximale diminuera.';
  }
  return 'À toi de jouer : choisis une tuile, puis une case éclairée.';
}

function renderPlayers() {
  const game = state.game;
  const cards = [state.you, state.opponent].filter(Boolean).map((player) => {
    const isYou = player.index === state.you.index;
    const details = game
      ? (isYou
          ? `${game.you.score} pts · main ${game.you.hand.length}/${game.you.capacity}`
          : `${game.opponent.score} pts · main ${game.opponent.handCount}/${game.opponent.capacity}`)
      : (isYou ? 'Hôte de la partie' : 'Adversaire');
    const active = game && game.phase !== 'finished' && game.currentPlayer === player.index;
    return `
      <div class="player-card ${active ? 'active' : ''}">
        <div class="name">
          <span>${escapeHtml(player.name)}${isYou ? ' (toi)' : ''}</span>
          <span class="dot ${player.connected ? 'on' : ''}" title="${player.connected ? 'Connecté' : 'Déconnecté'}"></span>
        </div>
        <div class="meta">${details}</div>
      </div>`;
  });
  if (!state.opponent) {
    cards.push('<div class="player-card"><div class="name"><span>En attente…</span></div><div class="meta">Le deuxième joueur n\'est pas encore arrivé.</div></div>');
  }
  elements.players.innerHTML = cards.join('');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function renderBoard() {
  const game = state.game;
  const valid = new Map();
  if (game && selectedTile !== null && game.currentPlayer === state.you.index && game.phase === 'playing') {
    for (const placement of game.you.playable[selectedTile] || []) {
      valid.set(placement.index, placement.points);
    }
  }

  elements.board.innerHTML = '';
  const board = game?.board || Array(81).fill(null).map((_, index) => index === 40 ? { value: 50, owner: null } : null);
  board.forEach((cell, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cell';
    if (cell) {
      button.textContent = cell.value;
      button.classList.add('filled');
      if (cell.owner === null) button.classList.add('center');
      else if (cell.owner === state.you.index) button.classList.add('mine');
      else button.classList.add('theirs');
      if (game?.lastMove?.index === index) button.classList.add('last');
      button.disabled = true;
    } else if (valid.has(index)) {
      button.classList.add('valid');
      button.dataset.points = `+${valid.get(index)}`;
      button.setAttribute('aria-label', `Poser ${selectedTile} ici pour ${valid.get(index)} point(s)`);
      button.addEventListener('click', () => placeTile(index));
    } else {
      button.disabled = true;
    }
    elements.board.appendChild(button);
  });
}

function renderHand() {
  const game = state.game;
  elements.hand.innerHTML = '';
  if (!game) {
    elements.handHint.textContent = 'La partie commencera dès que le deuxième joueur arrivera.';
    for (let i = 0; i < 4; i += 1) {
      const slot = document.createElement('button');
      slot.className = 'tile empty';
      slot.textContent = '·';
      slot.disabled = true;
      elements.hand.appendChild(slot);
    }
    return;
  }

  const myTurn = game.currentPlayer === state.you.index && game.phase !== 'finished';
  elements.handHint.textContent = game.phase === 'discard' && myTurn
    ? 'Clique sur la tuile à défausser.'
    : 'Les tuiles grisées ne peuvent pas être posées pour le moment.';

  for (let slotIndex = 0; slotIndex < 4; slotIndex += 1) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tile';

    if (slotIndex >= game.you.capacity) {
      button.classList.add('locked');
      button.innerHTML = '🔒<small>emplacement perdu</small>';
      button.disabled = true;
    } else if (slotIndex >= game.you.hand.length) {
      button.classList.add('empty');
      button.innerHTML = '·<small>vide</small>';
      button.disabled = true;
    } else {
      const value = game.you.hand[slotIndex];
      const playable = (game.you.playable[value] || []).length > 0;
      button.innerHTML = `${value}<small>${playable ? 'posable' : '🔒 impossible'}</small>`;
      if (!playable && game.phase !== 'discard') button.classList.add('locked');
      if (game.phase === 'discard' && myTurn) button.classList.add('discardable');
      if (selectedTile === value) button.classList.add('selected');
      button.disabled = !myTurn || (!playable && game.phase !== 'discard');
      button.addEventListener('click', () => {
        if (game.phase === 'discard') discardTile(value);
        else {
          selectedTile = selectedTile === value ? null : value;
          render();
        }
      });
    }
    elements.hand.appendChild(button);
  }
}

function historyText(entry) {
  const name = escapeHtml(playerName(entry.player));
  if (entry.type === 'place') return `${name} pose ${entry.value} (+${entry.points} pt${entry.points > 1 ? 's' : ''})`;
  if (entry.type === 'discard') return `${name} défausse ${entry.value} · main max ${entry.capacity}`;
  if (entry.type === 'draw') return `${name} pioche ${entry.count} tuile${entry.count > 1 ? 's' : ''}`;
  return '';
}

function renderHistory() {
  const history = state.game?.history || [];
  elements.history.innerHTML = [...history].reverse().map((entry) => `<li>${historyText(entry)}</li>`).join('')
    || '<li>Aucun coup pour le moment.</li>';
}

function render() {
  if (!state) return;
  elements.lobby.classList.add('hidden');
  elements.gamePanel.classList.remove('hidden');
  elements.roomCode.textContent = state.code;
  elements.status.textContent = statusText();
  elements.status.classList.toggle('warning', state.game?.phase === 'discard' && state.game.currentPlayer === state.you.index);
  elements.pileCount.textContent = state.game?.pileCount ?? 98;

  if (selectedTile !== null && !state.game?.you.hand.includes(selectedTile)) selectedTile = null;
  renderPlayers();
  renderBoard();
  renderHand();
  renderHistory();

  const finished = state.game?.phase === 'finished';
  elements.rematchButton.classList.toggle('hidden', !finished);
  if (finished) {
    const voted = state.rematchVotes.includes(state.you.index);
    elements.rematchButton.disabled = voted;
    elements.rematchButton.textContent = voted
      ? "En attente de l'autre joueur pour la revanche…"
      : 'Demander une revanche';
  }
}

async function placeTile(index) {
  if (selectedTile === null) return;
  const response = await emitWithAck('place', { value: selectedTile, index });
  if (!response?.ok) toast(response?.error || 'Coup refusé.');
  else selectedTile = null;
}

async function discardTile(value) {
  const response = await emitWithAck('discard', { value });
  if (!response?.ok) toast(response?.error || 'Défausse refusée.');
  else selectedTile = null;
}

elements.createButton.addEventListener('click', createRoom);
elements.joinButton.addEventListener('click', joinRoom);
elements.roomCodeInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') joinRoom();
});
elements.copyLinkButton.addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}?room=${state.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Lien d\'invitation copié.');
  } catch {
    prompt('Copie ce lien d\'invitation :', link);
  }
});
elements.rematchButton.addEventListener('click', async () => {
  const response = await emitWithAck('rematch', {});
  if (!response?.ok) toast(response?.error || 'Revanche impossible.');
});
elements.leaveButton.addEventListener('click', () => {
  if (state) localStorage.removeItem(`jeu50:token:${state.code}`);
  location.href = location.pathname;
});

socket.on('connect', () => {
  elements.connection.textContent = '● Connecté';
  elements.connection.className = 'connection online';
  // Reconnexion automatique si un code est dans l'URL et qu'un jeton est connu.
  const code = params.get('room')?.toUpperCase();
  if (code && localStorage.getItem(`jeu50:token:${code}`) && !state) joinRoom();
});
socket.on('disconnect', () => {
  elements.connection.textContent = '● Déconnecté, reconnexion…';
  elements.connection.className = 'connection offline';
});
socket.on('state', (newState) => {
  state = newState;
  render();
});
socket.on('replaced', () => toast('Cette partie a été ouverte dans un autre onglet.'));
