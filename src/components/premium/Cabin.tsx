import { trackPremium, type PremiumSurface } from '../../lib/premiumAnalytics';
import { useEffect, useRef, useState } from 'react';

export default function Cabin({ surface = 'tracker' }: { surface?: PremiumSurface }) {
  const [sound, setSound] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const level = useRef<GainNode | null>(null);
  const [volume, setVolume] = useState(0.65);

  useEffect(() => () => { void audio.current?.close().catch(() => undefined); }, []);

  async function toggleHum() {
    const next = !sound;
    setSound(next);
    setAudioError(false);
    const previous = audio.current;
    audio.current = null;
    level.current = null;
    void previous?.close().catch(() => undefined);
    if (!next) return;
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      audio.current = context;
      const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 140;
      const trim = context.createGain();
      trim.gain.value = 0.65;
      const fader = context.createGain();
      fader.gain.value = volume;
      level.current = fader;
      source.connect(filter).connect(trim).connect(fader).connect(context.destination);
      source.start();
      await context.resume();
      if (audio.current === context && context.state === 'running') trackPremium('premium_feature_used', { feature: 'sound', surface });
    } catch {
      if (context && audio.current !== context) return;
      audio.current = null;
      level.current = null;
      void context?.close().catch(() => undefined);
      setSound(false);
      setAudioError(true);
    }
  }

  return (
    <aside aria-label="Cabin controls" className="space-y-3 border-t border-gold/10 pt-3 text-sm">
      <button type="button" aria-pressed={sound} onClick={() => void toggleHum()}
        className="flex min-h-11 w-full items-center justify-between rounded-lg px-2 text-left hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
        <span className="flex items-center gap-2">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />
          </svg>
          Engine hum
        </span>
        <span className={`relative h-5 w-9 rounded-full transition-colors ${sound ? 'bg-gold' : 'bg-white/15'}`} aria-hidden="true">
          <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full transition-transform ${sound ? 'translate-x-4 bg-navy' : 'bg-muted-white/75'}`} />
        </span>
      </button>
      {sound && <label className="mt-2 flex items-center gap-2">
        Volume
        <input type="range" className="min-w-0 flex-1 accent-gold" min={0} max={1} step={0.05} value={volume} onChange={event => {
          const next = Number(event.target.value);
          setVolume(next);
          const gain = level.current;
          if (gain) gain.gain.setTargetAtTime(next, gain.context.currentTime, 0.02);
        }} />
      </label>}
      {audioError && <p role="alert">Audio could not start.</p>}
    </aside>
  );
}
