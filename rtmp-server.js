// Deploy this file to Fly.io: fly launch -> fly deploy
// TagLive REAL Bridge - 1 upload in, 3 platforms out
// Phone encodes ONCE -> Bridge fans out to FB / YT / TikTok
// This takes browser stream and pushes to FB/YT/TikTok with burned tags
// Tags are already burned in canvas on phone, bridge just forwards.
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { spawn } = require('child_process');

const app = express();
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

let ffmpeg = null;
let targets = [];
let chunkCount = 0;

app.get('/', (req, res) => {
  res.json({ ok: true, live: !!ffmpeg, targets: targets.length, chunks: chunkCount });
});

// Keep old /push for compatibility - now it really starts ffmpeg
app.post('/push', (req, res) => {
  const { rtmpUrl, streamKey, targets: t } = req.body || {};
  if (t && Array.isArray(t)) targets = t.filter(Boolean);
  else if (rtmpUrl) targets = [(rtmpUrl || '') + (streamKey || '')];
  if (!targets.length) return res.status(400).json({ ok: false, error: 'No RTMP target' });
  console.log('Pushing to:', targets);
  startFanout();
  res.json({ ok: true, pushingTo: targets });
});

app.post('/stop', (req, res) => {
  stopFanout();
  res.json({ ok: true, stopped: true });
});

// ONE ffmpeg = 1 decode, 3 outputs. Phone encodes ONCE.
function startFanout() {
  if (ffmpeg) return;
  if (!targets.length) return;
  const outs = targets.map(t => `[f=flv]${t}`).join('|');
  const args = [
    '-i', 'pipe:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-g', '50', '-keyint_min', '50',
    '-r', '24',
    '-b:v', '900k', '-maxrate', '1100k', '-bufsize', '1800k',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-ar', '44100',
    '-f', 'tee', outs
  ];
  console.log('FFmpeg fanout to', targets.length, 'targets');
  ffmpeg = spawn('ffmpeg', args);
  ffmpeg.stderr.on('data', () => {});
  ffmpeg.on('error', (e) => { console.log('FFmpeg error', e.message); ffmpeg = null; });
  ffmpeg.on('close', () => { ffmpeg = null; chunkCount = 0; console.log('FFmpeg closed'); });
}

function stopFanout() {
  try { if (ffmpeg && ffmpeg.stdin) ffmpeg.stdin.end(); } catch {}
  try { if (ffmpeg) ffmpeg.kill('SIGINT'); } catch {}
  ffmpeg = null;
  targets = [];
  chunkCount = 0;
  console.log('Fanout stopped');
}

wss.on('connection', (ws) => {
  ws.on('message', (msg) => {
    // Try JSON first = control message
    try {
      const text = msg.toString();
      if (text.startsWith('{')) {
        const d = JSON.parse(text);
        // NEW: page.tsx sends all 3 at once:
        // { type:'start_push_multi', targets:[fbUrl, ytUrl, tiktokUrl] }
        if (d.type === 'start_push_multi') {
          targets = (d.targets || []).filter(Boolean);
          console.log('Multi targets:', targets);
          startFanout();
          ws.send(JSON.stringify({ type: 'push_started' }));
          return;
        }
        // OLD: single push - still works
        if (d.type === 'start_push') {
          targets = [((d.rtmpUrl || '') + (d.streamKey || ''))];
          console.log('Single target:', targets);
          startFanout();
          ws.send(JSON.stringify({ type: 'push_started' }));
          return;
        }
        if (d.type === 'stop_push') {
          stopFanout();
          ws.send(JSON.stringify({ type: 'push_stopped' }));
          return;
        }
        return;
      }
    } catch (e) {}
    // Binary video chunk - pipe to ffmpeg
    if (ffmpeg && ffmpeg.stdin && !ffmpeg.stdin.destroyed) {
      // FIX SKIPPING: backpressure - don't flood ffmpeg
      if (ffmpeg.stdin.writableLength < 1000000) {
        try { ffmpeg.stdin.write(msg); chunkCount++; } catch {}
      }
    }
  });
  ws.on('close', () => {
    if (wss.clients.size === 0) stopFanout();
  });
  ws.on('error', () => {});
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log('TagLive Bridge running on ' + PORT));
