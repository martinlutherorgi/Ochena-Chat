const $ = (id) => document.getElementById(id);
const clientId = sessionStorage.getItem('ochena-id') || (() => {
  const id = crypto.randomUUID();
  sessionStorage.setItem('ochena-id', id);
  return id;
})();
const INTERESTS = ['music', 'movies', 'cricket', 'football', 'books', 'gaming', 'travel', 'food', 'study', 'tech', 'poetry', 'life'];
const picked = new Set();
let inChat = false;
let typingTimer = null;

for (const name of INTERESTS) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'chip'; b.textContent = name;
  b.onclick = () => {
    if (picked.has(name)) { picked.delete(name); b.classList.remove('on'); }
    else if (picked.size < 5) { picked.add(name); b.classList.add('on'); }
  };
  $('interests').appendChild(b);
}
let myGender = '';
let wantGender = 'anyone';
function refreshStart() { $('start').disabled = !($('adult').checked && myGender); }
$('adult').onchange = refreshStart;
for (const b of $('myGender').querySelectorAll('.chip')) {
  b.onclick = () => {
    myGender = b.dataset.value;
    for (const x of $('myGender').querySelectorAll('.chip')) x.classList.toggle('on', x === b);
    refreshStart();
  };
}
for (const b of $('wantGender').querySelectorAll('.chip')) {
  b.onclick = () => {
    wantGender = b.dataset.value;
    for (const x of $('wantGender').querySelectorAll('.chip')) x.classList.toggle('on', x === b);
  };
}

// Settings (saved on this device only)
const settings = JSON.parse(localStorage.getItem('ochena-settings') || '{}');
$('lightTheme').checked = !!settings.light;
$('soundOn').checked = settings.sound !== false;
document.body.classList.toggle('light', !!settings.light);
function saveSettings() {
  localStorage.setItem('ochena-settings', JSON.stringify({ light: $('lightTheme').checked, sound: $('soundOn').checked }));
  document.body.classList.toggle('light', $('lightTheme').checked);
}
$('lightTheme').onchange = saveSettings;
$('soundOn').onchange = saveSettings;
$('settingsBtn').onclick = () => $('settings').showModal();
function matchSound() {
  if (!$('soundOn').checked) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.18);
  } catch { /* no audio */ }
}

// Icebreaker games: sends a prompt both people can play from.
const GAMES = [
  '🎲 Two Truths and a Lie — tell me three things about you, one is a lie. I will guess!',
  '🎲 Would You Rather — mountains or the sea? Why?',
  '🎲 20 Questions — think of something, I will ask yes/no questions to guess it.',
  '🎲 This or That — tea or coffee? Rain or winter? City or village?',
  '🎲 Word Association — I say a word, you reply with the first word it brings to mind. Start: "monsoon"',
  '🎲 Story Builder — we write a story one sentence each. You start!'
];
$('game').onclick = async () => {
  if (!inChat) return;
  const text = GAMES[Math.floor(Math.random() * GAMES.length)];
  const { ok, data } = await api('/api/message', { text });
  if (ok) addMsg(data.text, 'me');
};

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, ...body }) });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}
function show(id) {
  for (const s of ['home', 'waiting', 'chat']) $(s).hidden = s !== id;
}
function addMsg(text, cls) {
  const d = document.createElement('div');
  d.className = 'msg ' + cls; d.textContent = text;
  $('messages').appendChild(d);
  $('messages').scrollTop = $('messages').scrollHeight;
}
function startChat(match) {
  inChat = true;
  matchSound();
  show('chat');
  $('messages').innerHTML = '';
  const region = match && match.region && match.region !== 'global' ? match.region : null;
  $('partnerMeta').textContent = [
    region ? 'Connected to a stranger · ' + region : 'Connected to a stranger',
    match && match.sharedInterests && match.sharedInterests.length ? 'Shared: ' + match.sharedInterests.join(', ') : ''
  ].filter(Boolean).join(' · ');
  addMsg('You are now chatting with a stranger. Say hello!', 'sys');
  $('input').focus();
}
async function queue() {
  show('waiting');
  const { data } = await api('/api/queue', { region: $('region').value, interests: [...picked], gender: myGender, wantGender });
  if (data.status === 'matched') startChat(data);
}
$('start').onclick = queue;
$('cancelWait').onclick = async () => { await api('/api/leave', {}); show('home'); };
$('next').onclick = async () => { inChat = false; await api('/api/leave', {}); queue(); };
$('end').onclick = async () => { inChat = false; await api('/api/leave', {}); show('home'); };
$('report').onclick = async () => {
  const reason = prompt('Report this stranger? Briefly, what happened?');
  if (reason === null) return;
  inChat = false;
  await api('/api/report', { reason });
  show('home');
  alert('Thanks — chat ended and you will not be matched with them again in this session.');
};
$('composer').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (!text || !inChat) return;
  $('input').value = '';
  api('/api/typing', { typing: false });
  const { ok, data } = await api('/api/message', { text });
  if (ok) addMsg(data.text, 'me');
  else addMsg(data.error || 'Message not sent.', 'sys');
};
$('input').addEventListener('input', () => {
  if (!inChat) return;
  api('/api/typing', { typing: true });
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => api('/api/typing', { typing: false }), 1500);
});

// Live events (Server-Sent Events)
const events = new EventSource('/api/events?clientId=' + encodeURIComponent(clientId));
events.addEventListener('matched', (e) => startChat(JSON.parse(e.data)));
events.addEventListener('message', (e) => { $('typing').hidden = true; addMsg(JSON.parse(e.data).text, 'them'); });
events.addEventListener('typing', (e) => { $('typing').hidden = !JSON.parse(e.data).typing; });
events.addEventListener('partner_left', () => {
  if (!inChat) return;
  inChat = false;
  $('typing').hidden = true;
  addMsg('The stranger left the chat. Tap Next to meet someone new.', 'sys');
});

async function refreshStats() {
  try {
    const s = await (await fetch('/api/stats')).json();
    $('onlineCount').textContent = s.online;
  } catch { /* offline */ }
}
refreshStats();
setInterval(refreshStats, 10000);
setInterval(() => api('/api/ping', {}), 30000);
