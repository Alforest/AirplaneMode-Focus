import BrainfmLink from '../shared/BrainfmLink';
import { placementEnabled } from '../../lib/brainfm';
import React from 'react';
import { motion } from 'framer-motion';
import { useFlightStore } from '../../store/flightStore';
import BoardingPassCard from './BoardingPassCard';

const showPartner = placementEnabled('boarding_pass');

const BoardingConfirm: React.FC = () => {
  const { departure, destination, flightInfo, durationMinutes, startFlight, setPhase, savedFlight } = useFlightStore();

  const [boarding, setBoarding] = React.useState(false);
  const boardingTimer = React.useRef<number>();
  React.useEffect(() => () => window.clearTimeout(boardingTimer.current), []);

  if (!departure || !destination || !flightInfo) return null;

  const handleBoard = () => {
    if (boarding) return;
    setBoarding(true);
    boardingTimer.current = window.setTimeout(() => {
      if (useFlightStore.getState().phase === 'boarding') startFlight();
    }, 900);
  };

  return (
    <div className="min-h-screen bg-navy relative overflow-hidden">
      {/* Background stars */}
      <div className="stars-container absolute inset-0 opacity-50" />
      <div className="absolute inset-0 bg-gradient-to-b from-navy via-midnight/30 to-navy pointer-events-none" />

      <div className="relative z-10 max-w-6xl mx-auto px-4 py-12">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className={showPartner ? "text-center mb-6" : "text-center mb-10"}
        >
          <button
            onClick={() => setPhase('departures')}
            className="absolute left-4 top-4 text-muted-white/30 hover:text-muted-white/60
            font-mono text-sm tracking-wider transition-colors flex items-center gap-2"
          >
            ← Departures
          </button>

          <div className="font-mono text-gold/50 text-xs uppercase tracking-widest mb-3">
            {flightInfo.airline} · {flightInfo.flightNumber}
          </div>
          <h2 className="font-serif text-4xl md:text-5xl text-muted-white">
            Your <span className="text-gold">Boarding Pass</span>
          </h2>
          <p className="text-muted-white/80 font-sans mt-3 text-sm">
            Pick one task to work on until you land in {destination.city}.
            <br />You can switch tabs while the timer runs.
          </p>
        </motion.div>

        {savedFlight && <p className="mx-auto mb-6 max-w-md rounded-xl border border-gold/20 bg-midnight p-4 text-sm text-gold/80">Starting this flight replaces your saved {savedFlight.departure.iata} → {savedFlight.destination.iata} flight without logging that unfinished session. Return to the terminal to resume it instead.</p>}

        {/* Single boarding pass */}
        <div className="max-w-md mx-auto">
          <motion.div
            animate={boarding ? { scale: 1.05, y: -10 } : { scale: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <BoardingPassCard
              departure={departure}
              destination={destination}
              flightInfo={flightInfo}
              durationMinutes={durationMinutes}
              index={0}
              amenity={showPartner && <BrainfmLink placement="boarding_pass" />}
              onSelect={handleBoard}
            />
          </motion.div>
        </div>

        {/* Mobile CTA — the pass's hover overlay never shows on touch screens */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.6 }}
          className="sm:hidden max-w-md mx-auto mt-6 px-1"
        >
          <button
            onClick={handleBoard}
            disabled={boarding}
            className="w-full bg-gold active:bg-amber text-navy font-mono font-bold
            py-4 rounded-xl tracking-widest uppercase text-sm transition-colors duration-200
            disabled:opacity-70 flex items-center justify-center gap-2.5"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/>
            </svg>
            {boarding ? 'Boarding…' : 'Board & start timer'}
          </button>
        </motion.div>

        {/* Hint — desktop, where the pass itself is the click target */}
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.8 }}
          className="hidden sm:block text-center text-muted-white/75 font-mono text-xs mt-8 tracking-widest uppercase"
        >
          Click your boarding pass to start the timer
        </motion.p>
      </div>
    </div>
  );
};

export default BoardingConfirm;
