const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const rooms = new Map();
const SUITS = ['m', 'p', 's'];
const NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONORS = ['', '東', '南', '西', '北', '中', '發', '白'];

function tileFace(code) {
  const suit = code[0];
  const value = Number(code.slice(1));
  if (suit === 'z') return HONORS[value];
  const suffix = { m: '萬', p: '筒', s: '索' }[suit];
  return `${NUMBERS[value - 1]}${suffix}`;
}

function makeTile(code) {
  return { id: crypto.randomUUID(), code, face: tileFace(code) };
}

function sortHand(hand) {
  const order = { m: 0, p: 1, s: 2, z: 3 };
  return hand.sort((a, b) => order[a.code[0]] - order[b.code[0]] || Number(a.code.slice(1)) - Number(b.code.slice(1)));
}

function buildWall() {
  const wall = [];
  for (const suit of SUITS) for (let n = 1; n <= 9; n++) for (let copy = 0; copy < 4; copy++) wall.push(makeTile(`${suit}${n}`));
  for (let n = 1; n <= 7; n++) for (let copy = 0; copy < 4; copy++) wall.push(makeTile(`z${n}`));
  for (let i = wall.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}

function countByCode(tiles) {
  const counts = Array(34).fill(0);
  for (const tile of tiles) counts[codeIndex(tile.code)]++;
  return counts;
}

function codeIndex(code) {
  const suitOffset = { m: 0, p: 9, s: 18, z: 27 }[code[0]];
  return suitOffset + Number(code.slice(1)) - 1;
}

function canWin(tiles, meldCount) {
  const setsNeeded = 5 - meldCount;
  if (tiles.length !== setsNeeded * 3 + 2) return false;
  const initial = countByCode(tiles);
  const memo = new Map();
  function finishSets(counts, left) {
    if (left === 0) return counts.every(n => n === 0);
    const key = `${left}|${counts.join('')}`;
    if (memo.has(key)) return memo.get(key);
    let first = counts.findIndex(n => n > 0);
    if (first < 0) return left === 0;
    let ok = false;
    if (counts[first] >= 3) {
      counts[first] -= 3;
      ok = finishSets(counts, left - 1);
      counts[first] += 3;
    }
    const suit = Math.floor(first / 9);
    const rank = first % 9;
    if (!ok && suit < 3 && rank <= 6 && counts[first + 1] && counts[first + 2]) {
      counts[first]--; counts[first + 1]--; counts[first + 2]--;
      ok = finishSets(counts, left - 1);
      counts[first]++; counts[first + 1]++; counts[first + 2]++;
    }
    memo.set(key, ok);
    return ok;
  }
  for (let i = 0; i < initial.length; i++) {
    if (initial[i] < 2) continue;
    initial[i] -= 2;
    const ok = finishSets(initial, setsNeeded);
    initial[i] += 2;
    if (ok) return true;
  }
  return false;
}

function tilesWithCode(hand, code, count) {
  return hand.filter(tile => tile.code === code).slice(0, count);
}

function chiOptions(hand, code) {
  if (code[0] === 'z') return [];
  const suit = code[0];
  const n = Number(code.slice(1));
  const options = [];
  for (const start of [n - 2, n - 1, n]) {
    if (start < 1 || start > 7) continue;
    const needed = [1, 2, 3].map(offset => `${suit}${start + offset - 1}`).filter(value => value !== code);
    const first = tilesWithCode(hand, needed[0], 1)[0];
    if (!first) continue;
    const second = tilesWithCode(hand, needed[1], 1).find(tile => tile.id !== first.id);
    if (second) options.push([first.id, second.id]);
  }
  return options;
}

function legalClaims(room, seat) {
  const game = room.game;
  const hand = game.hands[seat];
  const discarded = game.reaction.tile;
  const matching = tilesWithCode(hand, discarded.code, hand.length);
  return {
    hu: canWin([...hand, discarded], game.melds[seat].length),
    pong: matching.length >= 2,
    kong: matching.length >= 3,
    chiOptions: (seat === (game.reaction.from + 1) % 4) ? chiOptions(hand, discarded.code) : [],
  };
}

function findPlayer(room, token) {
  if (typeof token !== 'string') return null;
  return room.players.find(player => player && !player.bot && player.token === token) || null;
}

function findRoom(code) {
  return typeof code === 'string' ? rooms.get(code.trim().toUpperCase()) : null;
}

function publicRoom(room, player) {
  const me = room.players.indexOf(player);
  const publicPlayers = room.players.map((p, seat) => p ? {
    seat,
    name: p.name,
    bot: !!p.bot,
    host: p.id === room.hostId,
    online: p.bot || Date.now() - p.lastSeen < 15000,
  } : null);
  const view = { code: room.code, host: player.id === room.hostId, players: publicPlayers, status: room.status, me };
  if (room.status === 'waiting') return view;
  const game = room.game;
  const pendingForMe = game.phase === 'reaction' && game.reaction.pending.includes(me);
  const legal = pendingForMe ? legalClaims(room, me) : null;
  const canSelfHu = game.phase === 'discard' && game.current === me && canWin(game.hands[me], game.melds[me].length);
  const selfKongs = game.phase === 'discard' && game.current === me
    ? [...new Set(game.hands[me].map(tile => tile.code))].filter(code => tilesWithCode(game.hands[me], code, 4).length >= 4)
    : [];
  return {
    ...view,
    game: {
      phase: game.phase,
      current: game.current,
      wallCount: game.wall.length,
      round: game.round,
      message: game.message,
      scores: game.scores,
      hands: game.hands.map((hand, seat) => seat === me ? sortHand([...hand]) : null),
      handCounts: game.hands.map(hand => hand.length),
      melds: game.melds,
      rivers: game.rivers,
      lastDiscard: game.lastDiscard,
      pendingForMe,
      responded: pendingForMe && Object.prototype.hasOwnProperty.call(game.reaction.responses, me),
      pendingCount: game.phase === 'reaction' ? game.reaction.pending.filter(seat => !Object.prototype.hasOwnProperty.call(game.reaction.responses, seat)).length : 0,
      legal,
      canSelfHu,
      selfKongs,
    },
  };
}

function startGame(room) {
  const wall = buildWall();
  room.players = room.players.map((player, seat) => player || {
    id: `bot-${seat}-${crypto.randomUUID()}`,
    name: ['青竹', '白鷺', '紅豆', '山茶'][seat],
    bot: true,
    lastSeen: Date.now(),
  });
  const hands = [[], [], [], []];
  for (let round = 0; round < 16; round++) for (let seat = 0; seat < 4; seat++) hands[seat].push(wall.pop());
  hands.forEach(sortHand);
  room.status = 'playing';
  room.game = {
    phase: 'discard', current: 0, wall, hands,
    melds: [[], [], [], []], rivers: [[], [], [], []],
    scores: [25000, 25000, 25000, 25000], round: 1,
    message: `${room.players[0].name} 莊家先摸一張牌。`,
    lastDiscard: null,
  };
  drawForTurn(room, 0);
  scheduleBotTurn(room);
}

function drawForTurn(room, seat) {
  const game = room.game;
  if (!game.wall.length) {
    game.phase = 'ended';
    room.status = 'ended';
    game.message = '牌牆已摸完，本局流局。';
    return;
  }
  game.hands[seat].push(game.wall.pop());
  sortHand(game.hands[seat]);
  game.current = seat;
  game.phase = 'discard';
  game.message = `${room.players[seat].name} 摸牌，請選擇一張打出。`;
}

function finishGame(room, message) {
  if (!room.game) return;
  room.game.phase = 'ended';
  room.status = 'ended';
  room.game.message = message;
  clearTimeout(room.game.reactionTimer);
  clearTimeout(room.game.botTimer);
}

function discard(room, seat, tileId) {
  const game = room.game;
  if (room.status !== 'playing' || game.phase !== 'discard' || game.current !== seat) throw new Error('現在不是你的出牌回合。');
  const index = game.hands[seat].findIndex(tile => tile.id === tileId);
  if (index < 0) throw new Error('找不到這張牌，請重新整理牌面。');
  const tile = game.hands[seat].splice(index, 1)[0];
  const riverTile = { ...tile, from: seat, claimed: false };
  game.rivers[seat].push(riverTile);
  game.lastDiscard = { ...riverTile };
  const pending = [];
  for (let other = 0; other < 4; other++) {
    if (other === seat) continue;
    const legal = legalClaims({ ...room, game: { ...game, reaction: { tile, from: seat } } }, other);
    if (legal.hu || legal.pong || legal.kong || legal.chiOptions.length) pending.push(other);
  }
  game.phase = 'reaction';
  game.reaction = { from: seat, tile, pending, responses: {} };
  game.message = `${room.players[seat].name} 打出 ${tile.face}，請其他玩家決定是否吃、碰、槓或胡。`;
  game.reactionTimer = setTimeout(() => {
    if (room.status !== 'playing' || game.phase !== 'reaction') return;
    for (const other of game.reaction.pending) if (!Object.prototype.hasOwnProperty.call(game.reaction.responses, other)) game.reaction.responses[other] = { type: 'pass' };
    resolveReaction(room);
  }, 12000);
  for (const other of pending) if (room.players[other].bot) {
    setTimeout(() => {
      if (room.status !== 'playing' || game.phase !== 'reaction' || Object.prototype.hasOwnProperty.call(game.reaction.responses, other)) return;
      const legal = legalClaims(room, other);
      const type = legal.hu ? 'hu' : legal.pong && crypto.randomInt(100) < 35 ? 'pong' : legal.kong && crypto.randomInt(100) < 35 ? 'kong' : legal.chiOptions.length && crypto.randomInt(100) < 20 ? 'chi' : 'pass';
      game.reaction.responses[other] = { type, tileIds: type === 'chi' ? legal.chiOptions[0] : undefined };
      resolveReaction(room);
    }, 700 + crypto.randomInt(500));
  }
  if (pending.length === 0) resolveReaction(room);
}

function resolveReaction(room) {
  const game = room.game;
  if (!game || game.phase !== 'reaction') return;
  if (game.reaction.pending.some(seat => !Object.prototype.hasOwnProperty.call(game.reaction.responses, seat))) return;
  clearTimeout(game.reactionTimer);
  const { from, tile, pending, responses } = game.reaction;
  const priority = { hu: 0, kong: 1, pong: 1, chi: 2, pass: 9 };
  const claims = pending.map(seat => ({ seat, ...responses[seat] })).filter(claim => claim.type !== 'pass');
  claims.sort((a, b) => priority[a.type] - priority[b.type] || ((a.seat - from + 4) % 4) - ((b.seat - from + 4) % 4));
  const claim = claims[0];
  if (!claim) {
    game.reaction = null;
    drawForTurn(room, (from + 1) % 4);
    scheduleBotTurn(room);
    return;
  }
  if (claim.type === 'hu') {
    game.rivers[from][game.rivers[from].length - 1].claimed = true;
    game.scores[claim.seat] += 1000;
    game.scores[from] -= 1000;
    finishGame(room, `${room.players[claim.seat].name} 榮和！本局結束。`);
    return;
  }
  const hand = game.hands[claim.seat];
  let consumed = [];
  if (claim.type === 'chi') consumed = claim.tileIds.map(id => hand.find(tile => tile.id === id)).filter(Boolean);
  else consumed = tilesWithCode(hand, tile.code, claim.type === 'kong' ? 3 : 2);
  if (consumed.length !== (claim.type === 'chi' ? 2 : claim.type === 'kong' ? 3 : 2)) {
    game.reaction = null;
    drawForTurn(room, (from + 1) % 4);
    return;
  }
  for (const item of consumed) hand.splice(hand.findIndex(tile => tile.id === item.id), 1);
  game.rivers[from][game.rivers[from].length - 1].claimed = true;
  game.melds[claim.seat].push({ type: claim.type, tiles: [...consumed, tile], from });
  game.reaction = null;
  if (claim.type === 'kong') {
    game.message = `${room.players[claim.seat].name} 槓牌，補摸一張。`;
    drawForTurn(room, claim.seat);
  } else {
    game.current = claim.seat;
    game.phase = 'discard';
    game.message = `${room.players[claim.seat].name} ${claim.type === 'pong' ? '碰牌' : '吃牌'}，請打出一張。`;
  }
  scheduleBotTurn(room);
}

function doSelfKong(room, seat, code) {
  const game = room.game;
  const tiles = tilesWithCode(game.hands[seat], code, 4);
  if (tiles.length !== 4) throw new Error('手上沒有四張相同的牌。');
  for (const tile of tiles) game.hands[seat].splice(game.hands[seat].findIndex(item => item.id === tile.id), 1);
  game.melds[seat].push({ type: 'kong', tiles, from: seat });
  game.message = `${room.players[seat].name} 暗槓 ${tiles[0].face}，補摸一張。`;
  drawForTurn(room, seat);
  scheduleBotTurn(room);
}

function scheduleBotTurn(room) {
  const game = room.game;
  if (!game || room.status !== 'playing') return;
  clearTimeout(game.botTimer);
  if (game.phase !== 'discard' || !room.players[game.current].bot) return;
  const seat = game.current;
  game.botTimer = setTimeout(() => {
    if (room.status !== 'playing' || game.phase !== 'discard' || game.current !== seat) return;
    if (canWin(game.hands[seat], game.melds[seat].length) && crypto.randomInt(100) < 40) {
      game.scores[seat] += 1000;
      finishGame(room, `${room.players[seat].name} 自摸，恭喜胡牌！`);
      return;
    }
    const hand = game.hands[seat];
    const nonHonors = hand.filter(tile => tile.code[0] !== 'z');
    const tile = (nonHonors.length ? nonHonors : hand)[crypto.randomInt(nonHonors.length || hand.length)];
    discard(room, seat, tile.id);
  }, 850);
}

function act(room, player, body) {
  const seat = room.players.indexOf(player);
  if (seat < 0 || room.status !== 'playing') throw new Error('目前沒有進行中的牌局。');
  const game = room.game;
  if (body.type === 'discard') {
    discard(room, seat, body.tileId);
    return;
  }
  if (body.type === 'respond') {
    if (game.phase !== 'reaction' || !game.reaction.pending.includes(seat)) throw new Error('這張牌沒有可操作的選項。');
    if (Object.prototype.hasOwnProperty.call(game.reaction.responses, seat)) throw new Error('你已經選過了。');
    const kind = body.action;
    if (kind === 'pass') game.reaction.responses[seat] = { type: 'pass' };
    else {
      const legal = legalClaims(room, seat);
      if (kind === 'hu' && legal.hu) game.reaction.responses[seat] = { type: 'hu' };
      else if (kind === 'pong' && legal.pong) game.reaction.responses[seat] = { type: 'pong' };
      else if (kind === 'kong' && legal.kong) game.reaction.responses[seat] = { type: 'kong' };
      else if (kind === 'chi' && legal.chiOptions.some(pair => Array.isArray(body.tileIds) && pair.every(id => body.tileIds.includes(id)) && body.tileIds.every(id => pair.includes(id)))) game.reaction.responses[seat] = { type: 'chi', tileIds: body.tileIds };
      else throw new Error('這個動作目前不能使用。');
    }
    resolveReaction(room);
    return;
  }
  if (body.type === 'selfHu') {
    if (game.phase !== 'discard' || game.current !== seat || !canWin(game.hands[seat], game.melds[seat].length)) throw new Error('目前還不能自摸。');
    game.scores[seat] += 1000;
    finishGame(room, `${player.name} 自摸，恭喜胡牌！`);
    return;
  }
  if (body.type === 'kong') {
    if (game.phase !== 'discard' || game.current !== seat) throw new Error('現在不是你的出牌回合。');
    doSelfKong(room, seat, body.code);
    return;
  }
  throw new Error('不支援的遊戲動作。');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error('請求內容過大。'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('資料格式錯誤。')); }
    });
    req.on('error', reject);
  });
}

function makeCode() {
  let code;
  do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
  return code;
}

async function handleApi(req, res, url) {
  try {
    if (req.method === 'POST' && url.pathname === '/api/create') {
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 14);
      if (!name) return sendJson(res, 400, { error: '請先輸入暱稱。' });
      const code = makeCode();
      const player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, bot: false, lastSeen: Date.now() };
      const room = { code, hostId: player.id, players: [player, null, null, null], status: 'waiting', game: null, createdAt: Date.now() };
      rooms.set(code, room);
      return sendJson(res, 200, { code, token: player.token, name: player.name });
    }
    if (req.method === 'POST' && url.pathname === '/api/join') {
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 14);
      const code = String(body.code || '').trim().toUpperCase();
      const room = findRoom(code);
      if (!name) return sendJson(res, 400, { error: '請先輸入暱稱。' });
      if (!room || room.status !== 'waiting') return sendJson(res, 404, { error: '找不到可加入的等待中房間。' });
      const seat = room.players.findIndex(player => player === null);
      if (seat < 0) return sendJson(res, 409, { error: '這間房已經坐滿了。' });
      const player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, bot: false, lastSeen: Date.now() };
      room.players[seat] = player;
      return sendJson(res, 200, { code, token: player.token, name: player.name });
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      const room = findRoom(url.searchParams.get('code'));
      const player = room && findPlayer(room, url.searchParams.get('token'));
      if (!room || !player) return sendJson(res, 404, { error: '房間連線已失效，請重新加入。' });
      player.lastSeen = Date.now();
      return sendJson(res, 200, publicRoom(room, player));
    }
    if (req.method === 'POST' && url.pathname === '/api/action') {
      const body = await readJson(req);
      const room = findRoom(body.code);
      const player = room && findPlayer(room, body.token);
      if (!room || !player) return sendJson(res, 404, { error: '房間連線已失效，請重新加入。' });
      player.lastSeen = Date.now();
      if (body.type === 'start') {
        if (player.id !== room.hostId || room.status !== 'waiting') throw new Error('只有房主可以開始牌局。');
        startGame(room);
      } else if (body.type === 'leave') {
        if (room.status === 'waiting') {
          room.players[room.players.indexOf(player)] = null;
          if (player.id === room.hostId) {
            const nextHost = room.players.find(p => p && !p.bot);
            if (nextHost) room.hostId = nextHost.id;
            else rooms.delete(room.code);
          }
        } else if (room.status === 'playing') {
          const seat = room.players.indexOf(player);
          player.bot = true;
          player.token = null;
          player.name = ['青竹', '白鷺', '紅豆', '山茶'][seat];
          player.lastSeen = Date.now();
          if (player.id === room.hostId) {
            const nextHost = room.players.find(p => p && !p.bot);
            if (nextHost) room.hostId = nextHost.id;
          }
          if (!room.players.some(p => p && !p.bot)) {
            clearTimeout(room.game.botTimer);
            clearTimeout(room.game.reactionTimer);
            rooms.delete(room.code);
          } else if (room.game.phase === 'reaction' && room.game.reaction.pending.includes(seat)) {
            room.game.reaction.responses[seat] = { type: 'pass' };
            resolveReaction(room);
          } else if (room.game.phase === 'discard' && room.game.current === seat) {
            scheduleBotTurn(room);
          }
        }
        return sendJson(res, 200, { ok: true });
      } else act(room, player, body);
      return sendJson(res, 200, { ok: true });
    }
    sendJson(res, 404, { error: '找不到這個 API。' });
  } catch (error) {
    sendJson(res, 400, { error: error.message || '發生錯誤，請稍後再試。' });
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const STATIC_FILES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/app.js', 'app.js'],
  ['/styles.css', 'styles.css'],
]);

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  const relativePath = STATIC_FILES.get(url.pathname);
  if (!relativePath) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, relativePath);
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
});

setInterval(() => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms) if (room.status !== 'playing' && room.createdAt < cutoff) rooms.delete(code);
}, 60 * 60 * 1000).unref();

server.listen(PORT, '0.0.0.0', () => console.log(`青瓦麻將已啟動：http://localhost:${PORT}`));
