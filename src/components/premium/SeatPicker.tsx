import { trackPremium } from '../../lib/premiumAnalytics';
import { useFlightStore } from '../../store/flightStore';
import { getSeatLayout } from '../../utils/generateFlightInfo';

export default function SeatPicker() {
  const flightInfo = useFlightStore(state => state.flightInfo);
  if (!flightInfo) return null;
  const layout = getSeatLayout(flightInfo.seatClass);
  return (
    <details className="mx-auto mb-5 max-w-md rounded-xl border border-gold/20 bg-midnight p-4 text-sm">
      <summary className="cursor-pointer">
        Departure gate <strong className="font-mono text-gold">{flightInfo.gate}</strong>
        <span className="ml-3">Choose seat · <strong className="font-mono text-gold">{flightInfo.seat}</strong></span>
      </summary>
      <fieldset className="mt-3">
        <legend className="mb-2">{flightInfo.seatClass}</legend>
        <div className="max-h-56 space-y-1 overflow-y-auto pr-2">
          {layout.rows.map(row => <div className="flex justify-center gap-1" key={row}>
            {layout.letters.map((letter, index) => {
              const seat = `${row}${letter}`;
              const chosen = seat === flightInfo.seat;
              return <button key={seat} type="button" aria-pressed={chosen}
                className={`min-h-9 min-w-10 rounded border px-1 font-mono focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${index === layout.letters.length / 2 ? 'ml-3' : ''} ${chosen ? 'border-gold bg-gold text-navy' : 'border-gold/25 hover:border-gold'}`}
                onClick={() => {
                  if (chosen) return;
                  useFlightStore.setState({ flightInfo: { ...flightInfo, seat } });
                  trackPremium('premium_feature_used', { feature: 'seat', surface: 'boarding_pass' });
                }}>{seat}</button>;
            })}
          </div>)}
        </div>
      </fieldset>
    </details>
  );
}
