const app = document.getElementById('app');
const toastNode = document.getElementById('toast');
const STORAGE_KEY = 'qingwa-mahjong-session';
let session = null;
let roomState = null;
let pollTimer = null;
let selectedTile = null;
let toastTimer = null;
let busy = false;

const getSaved = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; } };
const saveSession = value => { session = value; localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); };
const clearSession = () => { session = null; roomState = null; localStorage.removeItem(STORAGE_KEY); clearInterval(pollTimer); };

function showToast(message) {
  toastNode.textContent = message;
  toastNode.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastNode.classList.remove('show'), 2600);
}

async function api(path, data) {
  const response = await fetch(path, data ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  } : undefined);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '連線暫時中斷，請再試一次。');
  return result;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function shell(content, hideHeader = false) {
  return `<div class="app-shell">${hideHeader ? '' : `<header class="topbar"><a class="brand" href="#" aria-label="青瓦麻將首頁"><span class="brand-mark">瓦</span><span><span class="brand-title">青瓦麻將</span><span class="brand-sub">QINGWA MAHJONG CLUB</span></span></a><div class="topbar-right"><span>一席清閒，好牌相伴</span><span class="online-pill"><i class="online-dot"></i>連線牌桌開放中</span></div></header>`}${content}</div>`;
}

function renderLogin() {
  clearInterval(pollTimer);
  app.innerHTML = shell(`<main class="landing"><section class="hero-copy"><div class="eyebrow">A TABLE FOR EVERYONE</div><h1>好牌手，<br><span class="accent">缺一不可。</span></h1><p class="hero-description">邀請朋友入座，線上連線開一桌。<br>今晚的風，剛好適合來一圈。</p><div class="tile-art" aria-hidden="true"><span class="art-tile">東</span><span class="art-tile">發</span><span class="art-tile">三</span><span class="art-tile">白</span></div><div class="hero-ornament">四方相聚 · 開桌即玩</div></section><section class="login-card"><h2>今晚，坐哪一桌？</h2><p class="card-subtitle">輸入暱稱，建立新房間或加入朋友的牌桌。</p><label class="field-label" for="nickname">你的暱稱</label><input id="nickname" class="text-input" maxlength="14" placeholder="怎麼稱呼你？" autocomplete="nickname"><button class="button button-primary wide" id="create-room" style="margin-top:18px">建立新牌桌 <span aria-hidden="true">↗</span></button><div class="form-divider">或加入朋友的房間</div><div class="join-row"><input id="room-code-input" class="text-input join-code" maxlength="6" placeholder="輸入 6 位房號" autocomplete="off"><button class="button button-secondary" id="join-room">加入牌桌</button></div><p class="fine-print">免註冊，使用暱稱即可入座。房間建立後可將房號分享給朋友。</p></section></main><div class="footer-note">青瓦麻將 · 和朋友一起，把今晚留久一點</div>`);
  const nameInput = document.getElementById('nickname');
  nameInput.value = localStorage.getItem('qingwa-mahjong-name') || '';
  document.getElementById('create-room').onclick = () => createRoom();
  document.getElementById('join-room').onclick = () => joinRoom();
  document.getElementById('room-code-input').addEventListener('keydown', event => { if (event.key === 'Enter') joinRoom(); });
  nameInput.addEventListener('keydown', event => { if (event.key === 'Enter') createRoom(); });
}

function nickname() {
  const value = document.getElementById('nickname')?.value.trim();
  if (!value) throw new Error('先留個暱稱，朋友才知道你入座了。');
  localStorage.setItem('qingwa-mahjong-name', value);
  return value;
}

async function createRoom() {
  try { const result = await api('/api/create', { name: nickname() }); enterRoom(result); }
  catch (error) { showToast(error.message); }
}

async function joinRoom() {
  try {
    const code = document.getElementById('room-code-input').value.trim().toUpperCase();
    if (!code) throw new Error('輸入朋友分享的房號就能入座。');
    const result = await api('/api/join', { name: nickname(), code });
    enterRoom(result);
  } catch (error) { showToast(error.message); }
}

function enterRoom(result) {
  saveSession({ code: result.code, token: result.token, name: result.name });
  selectedTile = null;
  refreshState();
  clearInterval(pollTimer);
  pollTimer = setInterval(refreshState, 1200);
}

async function refreshState() {
  if (!session || busy) return;
  try {
    const next = await api(`/api/state?code=${encodeURIComponent(session.code)}&token=${encodeURIComponent(session.token)}`);
    roomState = next;
    renderState();
  } catch (error) {
    if (error.message.includes('失效')) { clearSession(); renderLogin(); showToast(error.message); }
  }
}

async function sendAction(body) {
  if (!session || busy) return;
  busy = true;
  try {
    await api('/api/action', { ...body, code: session.code, token: session.token });
    await refreshState();
  } catch (error) { showToast(error.message); }
  finally { busy = false; }
}

function seatCard(player, index, host) {
  if (!player) return `<div class="seat-card"><div class="seat-avatar empty">＋</div><div><div class="seat-name">等待入座</div><div class="seat-caption">分享房號，邀朋友加入</div></div><span class="seat-flag">${['東','南','西','北'][index]}位</span></div>`;
  return `<div class="seat-card"><div class="seat-avatar">${player.bot ? '梅' : escapeHtml(player.name.slice(0,1))}</div><div><div class="seat-name">${escapeHtml(player.name)}</div><div class="seat-caption">${player.bot ? '電腦棋手' : player.online ? '已連線' : '暫時離線'}${player.host ? ' · 房主' : ''}</div></div><span class="seat-flag">${['東','南','西','北'][index]}位</span></div>`;
}

function renderLobby(state) {
  const occupied = state.players.filter(Boolean).length;
  const allReady = occupied === 4;
  app.innerHTML = shell(`<main class="section"><div class="section-head"><div><div class="section-kicker">YOUR PRIVATE TABLE</div><h1 class="section-title">房間已開好，等朋友入座。</h1></div><span class="online-pill"><i class="online-dot"></i>等待玩家加入</span></div><div class="room-layout"><section class="panel room-main"><div class="room-code-row"><div><div class="room-code-label">分享這組房號給朋友</div><div class="room-code">${state.code}</div></div><button class="button button-secondary button-small" id="copy-code">複製房號</button></div><div class="seat-grid">${state.players.map((player, index) => seatCard(player, index)).join('')}</div><div class="room-actions"><div class="room-hint">${allReady ? '四位玩家都到齊了。房主可以開始這一局。' : `目前 ${occupied} / 4 位玩家，等大家入座後就能開始。你也可以讓電腦棋手補位。`}</div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="button button-secondary button-small" id="leave-room">離開房間</button>${state.host ? `<button class="button button-primary" id="start-game">${allReady ? '開始牌局' : 'AI 補位，現在開桌'}</button>` : ''}</div></div></section><aside class="panel side-panel"><h3 class="side-title">開桌小指南</h3><div class="step"><span class="step-no">01</span><div><strong>把房號傳給牌友</strong><p>朋友輸入房號和暱稱，就能直接加入。</p></div></div><div class="step"><span class="step-no">02</span><div><strong>四人入座，或讓 AI 補位</strong><p>房主可等真人到齊，也可以先用電腦棋手開局。</p></div></div><div class="step"><span class="step-no">03</span><div><strong>輪流摸牌、出牌</strong><p>十六張麻將，吃碰槓胡由牌桌即時同步。</p></div></div></aside></div><div class="footer-note">房間 ${state.code} · 分享同一個網站網址就能一起玩</div></main>`);
  document.getElementById('copy-code').onclick = async () => {
    try { await navigator.clipboard.writeText(state.code); showToast('房號已複製，可以傳給朋友了。'); }
    catch { showToast(`房號是 ${state.code}，複製後分享給朋友即可。`); }
  };
  document.getElementById('leave-room').onclick = leaveRoom;
  document.getElementById('start-game')?.addEventListener('click', () => sendAction({ type: 'start' }));
}

function suitClass(code) { return ({ m: 'suit-m', p: 'suit-p', s: 'suit-s', z: 'suit-z' })[code?.[0]] || ''; }
function tileMarkup(tile, small = false, selected = false) {
  const honor = tile.code[0] === 'z';
  const main = honor ? tile.face : tile.face.slice(0, -1);
  const sub = honor ? '字牌' : tile.face.slice(-1);
  return `<span class="${small ? 'river-tile' : 'hand-tile'} ${suitClass(tile.code)}${tile.claimed ? ' claimed' : ''}${selected ? ' selected' : ''}" data-tile-id="${tile.id}" title="${tile.face}"><span class="${small ? '' : 'tile-main'}">${escapeHtml(small ? tile.face : main)}</span>${small ? '' : `<span class="tile-sub">${escapeHtml(sub)}</span>`}</span>`;
}

function meldMarkup(meld) {
  return `<span class="meld">${meld.tiles.map(tile => `<span class="river-tile ${suitClass(tile.code)}" title="${escapeHtml(tile.face)}">${escapeHtml(tile.face)}</span>`).join('')}</span>`;
}

function userRelativeSeats(state) {
  return { left: (state.me + 3) % 4, top: (state.me + 2) % 4, right: (state.me + 1) % 4, bottom: state.me };
}

function playerBoard(state, game, pos, seat) {
  const player = state.players[seat];
  if (!player) return '';
  const current = game.phase === 'discard' && game.current === seat;
  const side = pos === 'left' || pos === 'right';
  const backs = Array.from({ length: Math.min(game.handCounts[seat], side ? 8 : 16) }, () => '<i class="back-tile"></i>').join('');
  const rivers = game.rivers[seat].map(tile => tileMarkup(tile, true)).join('');
  const melds = game.melds[seat].map(meldMarkup).join('');
  const name = pos === 'bottom' ? `${escapeHtml(player.name)} · 你` : escapeHtml(player.name);
  return `<div class="player-seat ${pos}${current ? ' current' : ''}"><div class="player-tag"><span class="player-wind">${['東','南','西','北'][seat]}</span><span class="player-name">${name}</span><span class="player-score">${game.scores[seat].toLocaleString()}</span><i class="player-presence${player.online ? '' : ' offline'}"></i></div>${pos === 'bottom' ? '' : `<div class="back-row">${backs}</div>`}<div class="meld-row">${melds}</div><div class="river">${rivers}</div></div>`;
}

function actionContent(state, game) {
  const mine = state.me;
  if (game.phase === 'ended') return `<div class="action-copy">${escapeHtml(game.message)}</div><button class="button button-primary wide" id="end-home">回到大廳</button>`;
  if (game.phase === 'reaction') {
    if (!game.pendingForMe) return `<div class="action-copy"><span class="wait-pulse"></span>${escapeHtml(game.message)}</div><div class="action-copy">${game.pendingCount ? `還有 ${game.pendingCount} 位玩家正在決定。` : '正在整理牌局…'}</div>`;
    if (game.responded) return `<div class="action-copy"><span class="wait-pulse"></span>已收到你的選擇，等待其他玩家回應。</div>`;
    const legal = game.legal;
    let buttons = '';
    if (legal.hu) buttons += '<button class="button button-gold" data-response="hu">胡</button>';
    if (legal.kong) buttons += '<button class="button button-secondary" data-response="kong">槓</button>';
    if (legal.pong) buttons += '<button class="button button-secondary" data-response="pong">碰</button>';
    for (const [index, pair] of legal.chiOptions.entries()) buttons += `<button class="button button-secondary chi-option" data-chi="${pair.join(',')}"><span>吃</span><span class="chi-label">${index + 1} 組牌型</span></button>`;
    buttons += '<button class="button button-secondary" data-response="pass">跳過</button>';
    return `<div class="action-copy">${escapeHtml(game.message)}</div><div class="action-buttons">${buttons}</div>`;
  }
  if (game.current === mine) {
    const canDiscard = (game.hands[mine] || []).length;
    return `<div class="action-copy">${game.canSelfHu ? '手牌已成牌，可以選擇自摸。' : '輪到你了。點選手牌，再按出牌。'}</div><div class="action-buttons">${game.canSelfHu ? '<button class="button button-gold wide" id="self-hu">自摸胡牌</button>' : ''}${game.selfKongs.map(code => `<button class="button button-secondary" data-kong="${code}">暗槓 ${code.slice(1)}</button>`).join('')}${canDiscard ? '<button class="button button-primary wide" id="discard-selected" disabled>打出選牌</button>' : ''}</div>`;
  }
  return `<div class="action-copy"><span class="wait-pulse"></span>${escapeHtml(game.message)}</div>`;
}

function renderGame(state) {
  const game = state.game;
  const seats = userRelativeSeats(state);
  const hand = game.hands[state.me] || [];
  const selectedExists = hand.some(tile => tile.id === selectedTile);
  if (!selectedExists) selectedTile = null;
  const handView = hand.map(tile => tileMarkup(tile, false, selectedTile === tile.id)).join('');
  const center = `<div class="table-center"><div class="center-compass"><span>青瓦</span>和</div><div class="wall-count">牌牆剩餘 ${game.wallCount} 張</div><div class="table-message">${escapeHtml(game.message)}</div>${game.lastDiscard ? `<div class="river-tile ${suitClass(game.lastDiscard.code)}" style="margin-top:10px;width:34px;height:41px;font-size:12px">${escapeHtml(game.lastDiscard.face)}</div>` : ''}</div>`;
  app.innerHTML = shell(`<main class="game-shell"><div class="game-topline"><div class="game-room"><span class="online-pill"><i class="online-dot"></i>牌局進行中</span><strong>房間 ${state.code}</strong><small>第 ${game.round} 局 · 十六張</small></div><div class="game-actions"><button class="button button-secondary button-small" id="copy-game-code">分享房號</button><button class="button button-danger button-small" id="leave-game">離開</button></div></div><div class="game-layout"><section class="table-panel"><div class="table-grid">${playerBoard(state, game, 'top', seats.top)}${playerBoard(state, game, 'left', seats.left)}${center}${playerBoard(state, game, 'right', seats.right)}<div class="player-seat bottom${game.current === state.me ? ' current' : ''}"><div class="player-tag"><span class="player-wind">${['東','南','西','北'][state.me]}</span><span class="player-name">${escapeHtml(state.players[state.me].name)} · 你</span><span class="player-score">${game.scores[state.me].toLocaleString()}</span></div>${playerBoardMelds(game.melds[state.me])}<div class="river">${game.rivers[state.me].map(tile => tileMarkup(tile, true)).join('')}</div><div class="hand-row">${handView}</div></div></div></section><aside class="table-side"><section class="side-card"><h3>牌桌動作</h3><div id="action-area">${actionContent(state, game)}</div></section><section class="side-card"><h3>本局分數</h3><div class="score-list">${state.players.map((player, seat) => `<div class="score-row"><span>${['東','南','西','北'][seat]}位 · ${escapeHtml(player.name)}</span><strong>${game.scores[seat].toLocaleString()}</strong></div>`).join('')}</div></section><section class="side-card rules-card"><h3>牌桌提示</h3><ul class="rules-list"><li>十六張麻將，吃牌限上家。</li><li>碰、槓、胡可回應任何一家。</li><li>胡牌由五組順子或刻子，加一對將組成。</li><li>牌局結束後可回到大廳另開新桌。</li></ul></section></aside></div></main>`);
  document.querySelectorAll('.hand-tile').forEach(tile => tile.addEventListener('click', () => {
    if (game.phase !== 'discard' || game.current !== state.me) return;
    selectedTile = selectedTile === tile.dataset.tileId ? null : tile.dataset.tileId;
    renderGame(state);
  }));
  document.getElementById('discard-selected')?.addEventListener('click', () => { if (selectedTile) sendAction({ type: 'discard', tileId: selectedTile }); });
  const discardButton = document.getElementById('discard-selected');
  if (discardButton) discardButton.disabled = !selectedTile;
  document.getElementById('self-hu')?.addEventListener('click', () => sendAction({ type: 'selfHu' }));
  document.querySelectorAll('[data-kong]').forEach(button => button.addEventListener('click', () => sendAction({ type: 'kong', code: button.dataset.kong })));
  document.querySelectorAll('[data-response]').forEach(button => button.addEventListener('click', () => sendAction({ type: 'respond', action: button.dataset.response })));
  document.querySelectorAll('[data-chi]').forEach(button => button.addEventListener('click', () => sendAction({ type: 'respond', action: 'chi', tileIds: button.dataset.chi.split(',') })));
  document.getElementById('copy-game-code').onclick = async () => { try { await navigator.clipboard.writeText(`${location.origin} · 房號 ${state.code}`); showToast('房號已複製，可以傳給朋友了。'); } catch { showToast(`分享網站網址，並告訴朋友房號 ${state.code}。`); } };
  document.getElementById('leave-game').onclick = leaveRoom;
  document.getElementById('end-home')?.addEventListener('click', leaveRoom);
}

function playerBoardMelds(melds) {
  return `<div class="meld-row">${melds.map(meldMarkup).join('')}</div>`;
}

function renderState() {
  if (!roomState) return;
  if (roomState.status === 'playing' || roomState.status === 'ended') renderGame(roomState);
  else renderLobby(roomState);
}

async function leaveRoom() {
  try { await api('/api/action', { type: 'leave', code: session.code, token: session.token }); } catch {}
  clearSession();
  renderLogin();
}

async function init() {
  const saved = getSaved();
  if (!saved?.code || !saved?.token) return renderLogin();
  session = saved;
  await refreshState();
  if (roomState) pollTimer = setInterval(refreshState, 1200);
}

init();
