(() => {
  'use strict';

  const CONTRACT = 5;            // secondes de contraction
  const REST = 10;               // secondes de repos
  const CYCLE = CONTRACT + REST;
  const MIN_MIN = 1;
  const MAX_MIN = 60;

  // Debug : ?speed=10 accélère l'horloge (non exposé dans l'interface).
  const speed = Math.max(1, Number(new URLSearchParams(location.search).get('speed')) || 1);

  const $ = (id) => document.getElementById(id);
  const views = { setup: $('view-setup'), run: $('view-run'), done: $('view-done') };
  const els = {
    minutes: $('minutes'),
    setupInfo: $('setup-info'),
    phaseLabel: $('phase-label'),
    phaseCount: $('phase-count'),
    phaseBar: $('phase-bar'),
    totalLeft: $('total-left'),
    rep: $('rep'),
    pause: $('btn-pause'),
    doneInfo: $('done-info'),
  };

  // ---------- Durée ----------

  const clampMinutes = (v) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 5;
    return Math.min(MAX_MIN, Math.max(MIN_MIN, n));
  };

  // Fin réelle : si la durée tombe pendant une contraction, on la laisse finir.
  // Si elle tombe pile au début d'un cycle, on n'en démarre pas un nouveau.
  const computeEnd = (durationSec) => {
    const pos = durationSec % CYCLE;
    return pos > 0 && pos < CONTRACT ? durationSec - pos + CONTRACT : durationSec;
  };

  const updateSetupInfo = () => {
    const end = computeEnd(clampMinutes(els.minutes.value) * 60);
    const reps = Math.ceil(end / CYCLE);
    els.setupInfo.textContent = `${reps} contraction${reps > 1 ? 's' : ''}`;
  };

  const setMinutes = (v) => {
    els.minutes.value = clampMinutes(v);
    updateSetupInfo();
  };

  $('btn-minus').addEventListener('click', () => setMinutes(clampMinutes(els.minutes.value) - 1));
  $('btn-plus').addEventListener('click', () => setMinutes(clampMinutes(els.minutes.value) + 1));
  els.minutes.addEventListener('input', updateSetupInfo);
  els.minutes.addEventListener('change', () => setMinutes(els.minutes.value));

  // ---------- Son ----------

  let audio = null;

  const unlockAudio = () => {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audio) audio = new Ctx();
    if (audio.state === 'suspended') audio.resume();
  };

  const beep = (freq, duration = 0.18, delay = 0) => {
    if (!audio) return;
    const t0 = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.4, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(audio.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  };

  const sounds = {
    contract: () => beep(880),
    rest: () => beep(440, 0.25),
    done: () => { beep(660, 0.15); beep(660, 0.15, 0.22); beep(990, 0.35, 0.44); },
  };

  // ---------- Écran allumé ----------

  let wakeLock = null;

  const requestWakeLock = async () => {
    if (!('wakeLock' in navigator) || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* refusé ou non supporté : on continue sans */ }
  };

  const releaseWakeLock = () => {
    if (wakeLock) wakeLock.release().catch(() => {});
    wakeLock = null;
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.running && !state.paused) requestWakeLock();
  });

  // ---------- Séance ----------

  const state = {
    running: false,
    paused: false,
    startedAt: 0,   // performance.now() corrigé du temps de pause
    pausedAt: 0,
    end: 0,         // secondes
    reps: 0,
    lastPhaseKey: '',
    raf: 0,
    interval: 0,
  };

  const elapsed = () => {
    const now = state.paused ? state.pausedAt : performance.now();
    return ((now - state.startedAt) / 1000) * speed;
  };

  const fmt = (sec) => {
    const s = Math.max(0, Math.ceil(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  const show = (name) => {
    for (const [key, el] of Object.entries(views)) el.classList.toggle('hidden', key !== name);
  };

  const render = () => {
    if (!state.running) return;
    const t = elapsed();

    if (t >= state.end) {
      finish();
      return;
    }

    const cycle = Math.floor(t / CYCLE);
    const pos = t - cycle * CYCLE;
    const contracting = pos < CONTRACT;
    const phaseLen = contracting ? CONTRACT : REST;
    const phasePos = contracting ? pos : pos - CONTRACT;

    const key = `${cycle}-${contracting ? 'c' : 'r'}`;
    if (key !== state.lastPhaseKey) {
      state.lastPhaseKey = key;
      (contracting ? sounds.contract : sounds.rest)();
      views.run.dataset.phase = contracting ? 'contract' : 'rest';
      els.phaseLabel.textContent = contracting ? 'Contracte' : 'Relâche';
      els.rep.textContent = `${cycle + 1} / ${state.reps}`;
    }

    els.phaseCount.textContent = Math.max(1, Math.ceil(phaseLen - phasePos));
    els.phaseBar.style.width = `${Math.min(100, (phasePos / phaseLen) * 100)}%`;
    els.totalLeft.textContent = fmt((state.end - t) / speed);
  };

  const loop = () => {
    render();
    if (state.running && !state.paused) state.raf = requestAnimationFrame(loop);
  };

  const startTicking = () => {
    cancelAnimationFrame(state.raf);
    clearInterval(state.interval);
    state.raf = requestAnimationFrame(loop);
    // rAF est gelé en arrière-plan : l'intervalle garde les bips et la fin à l'heure.
    state.interval = setInterval(render, 250);
  };

  const stopTicking = () => {
    cancelAnimationFrame(state.raf);
    clearInterval(state.interval);
  };

  const start = () => {
    unlockAudio();
    const minutes = clampMinutes(els.minutes.value);
    els.minutes.value = minutes;
    state.end = computeEnd(minutes * 60);
    state.reps = Math.ceil(state.end / CYCLE);
    state.running = true;
    state.paused = false;
    state.lastPhaseKey = '';
    state.startedAt = performance.now();
    views.run.classList.remove('paused');
    els.pause.textContent = 'Pause';
    show('run');
    requestWakeLock();
    render();
    startTicking();
  };

  const togglePause = () => {
    if (!state.running) return;
    if (state.paused) {
      unlockAudio();
      state.startedAt += performance.now() - state.pausedAt;
      state.paused = false;
      views.run.classList.remove('paused');
      els.pause.textContent = 'Pause';
      requestWakeLock();
      startTicking();
    } else {
      state.pausedAt = performance.now();
      state.paused = true;
      stopTicking();
      views.run.classList.add('paused');
      els.pause.textContent = 'Reprendre';
      releaseWakeLock();
    }
  };

  const stop = () => {
    state.running = false;
    state.paused = false;
    stopTicking();
    releaseWakeLock();
    show('setup');
  };

  const finish = () => {
    state.running = false;
    stopTicking();
    releaseWakeLock();
    sounds.done();
    const mins = Math.round((state.end / 60) * 10) / 10;
    els.doneInfo.textContent =
      `${state.reps} contraction${state.reps > 1 ? 's' : ''} en ${String(mins).replace('.', ',')} min.`;
    show('done');
  };

  $('btn-start').addEventListener('click', start);
  els.pause.addEventListener('click', togglePause);
  $('btn-stop').addEventListener('click', stop);
  $('btn-again').addEventListener('click', () => show('setup'));

  updateSetupInfo();
})();
