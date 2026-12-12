// Live microphone → Parakeet on the sorter card (self-hosted speech to text), one request per phrase.
// Same interface as stt.js (startStt), so app.js picks either one from /api/config (sttProvider).
// The local server's POST /api/stt forwards a phrase (16 kHz mono WAV) to the card and keeps the card
// key on the server, as /api/stt-token does for ElevenLabs.
//
// Phrases: the mic worklet posts 100 ms PCM16 chunks; a chunk above the voice level starts a phrase
// (with 300 ms of pre-roll), 700 ms below it ends one, as ElevenLabs' VAD does (stt.js VAD). Parakeet
// has no partial transcripts: onPartial shows "…" while a phrase is being heard and transcribed.
// Push to talk: while the gate is closed no chunk counts as voice, so nothing is sent.
const SAMPLE_RATE = 16000;
const CHUNK_S = 0.1;
const SILENCE_S = 0.7; // = stt.js vad_silence_threshold_secs
const MIN_SPEECH_S = 0.25; // = stt.js min_speech_duration_ms
const MAX_PHRASE_S = 30;
const PREROLL_CHUNKS = 3;
const VOICE_LEVEL = 0.01; // as stt.js

function rms(buffer) {
  const s = new Int16Array(buffer);
  let e = 0;
  for (const v of s) e += (v / 32768) ** 2;
  return Math.sqrt(e / Math.max(1, s.length));
}

export function levelOf(value) {
  if (!(value > 0)) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(value) + 50) / 42));
}

/** PCM16 chunks → a 16 kHz mono WAV blob. */
export function wavOf(chunks) {
  const n = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new DataView(new ArrayBuffer(44 + n));
  const str = (o, t) => [...t].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + n, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, SAMPLE_RATE, true);
  out.setUint32(28, SAMPLE_RATE * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n, true);
  let o = 44;
  for (const c of chunks) {
    new Uint8Array(out.buffer, o, c.byteLength).set(new Uint8Array(c));
    o += c.byteLength;
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

/**
 * Start listening: microphone and the audio graph. Resolves with { setGate, stop } once both are up.
 * onCommitted gets each phrase's text, in the order the phrases were said.
 */
export async function startStt({
  onPartial,
  onCommitted,
  onStatus,
  onError,
  gated = false,
  onVoice = () => {},
  onLevel = () => {},
}) {
  let stream = null;
  let ctx = null;
  let ended = false;
  let open = !gated;
  let released = false;
  let phrase = null; // { chunks, voiced, silent }
  const preroll = [];
  let queue = Promise.resolve(); // keeps transcripts in the order the phrases were said
  const release = () => {
    if (released) return;
    released = true;
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
    onLevel(0);
  };

  const send = (chunks) => {
    const body = wavOf(chunks);
    const pending = fetch('/api/stt', {
      method: 'POST',
      headers: { 'content-type': 'audio/wav' },
      body,
      redirect: 'manual',
    }).then(async (res) => {
      if (res.type === 'opaqueredirect' || res.status === 401)
        throw new Error('Session expired — reload the page to sign in again.');
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Speech to text failed (${res.status})`);
      return (out.text ?? '').trim();
    });
    queue = queue.then(async () => {
      try {
        const text = await pending;
        // delivered even after stop(): the last phrase was said before the button was pressed
        if (text) onCommitted(text);
        else onPartial('');
      } catch (error) {
        onError(error.message);
      }
    });
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    onStatus('connecting');
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule('mic-worklet.js');
    if (ended) throw new Error('Stopped while the microphone started');
    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'pcm16-downsampler');
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(worklet).connect(mute).connect(ctx.destination);
    worklet.port.onmessage = (event) => {
      if (ended) return;
      const pcm = event.data;
      const level = open ? rms(pcm) : 0;
      onLevel(level);
      const voice = level > VOICE_LEVEL;
      if (voice) onVoice(performance.now());
      if (!phrase) {
        preroll.push(pcm);
        if (preroll.length > PREROLL_CHUNKS) preroll.shift();
        if (voice) {
          phrase = { chunks: preroll.splice(0), voiced: CHUNK_S, silent: 0 };
          onPartial('…');
        }
        return;
      }
      phrase.chunks.push(pcm);
      phrase.voiced += voice ? CHUNK_S : 0;
      phrase.silent = voice ? 0 : phrase.silent + CHUNK_S;
      if (phrase.silent >= SILENCE_S || phrase.chunks.length * CHUNK_S >= MAX_PHRASE_S) {
        const done = phrase;
        phrase = null;
        if (done.voiced >= MIN_SPEECH_S) send(done.chunks);
        else onPartial('');
      }
    };
    onStatus(open ? 'listening' : 'gated');
  } catch (error) {
    ended = true;
    release();
    throw error;
  }

  return {
    setGate(next) {
      open = next;
      onStatus(open ? 'listening' : 'gated');
    },
    stop() {
      if (phrase && phrase.voiced >= MIN_SPEECH_S) send(phrase.chunks); // the last words still count
      phrase = null;
      ended = true;
      release();
      onStatus('stopped');
    },
  };
}
