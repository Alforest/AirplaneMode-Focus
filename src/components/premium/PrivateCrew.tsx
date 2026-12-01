import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

type Entry = { nickname: string; minutes: number; destinations: number; is_you: boolean };
type Board = { role: 'owner' | 'tester'; nickname: string | null; entries: Entry[]; invitations: string[] };
type Ranking = 'minutes' | 'destinations';

export default function PrivateCrew({ onAccessRevoked }: { onAccessRevoked: () => void }) {
  const [open, setOpen] = useState(false);
  const [board, setBoard] = useState<Board | null>(null);
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ranking, setRanking] = useState<Ranking>('minutes');
  const changes = useRef(0);
  const updating = useRef(false);

  useEffect(() => {
    if (!open || !supabase) return;
    const client = supabase;
    let active = true;
    async function reload() {
      if (updating.current) return;
      const version = changes.current;
      try {
        const result = await client.rpc('preview_crew_board');
        if (!active || version !== changes.current) return;
        if (result.error) throw result.error;
        if (!result.data) {
          onAccessRevoked();
          return;
        }
        setBoard(result.data);
        setError('');
      } catch {
        if (active && version === changes.current) setError('Unable to load the private crew.');
      }
    }
    void reload();
    const interval = window.setInterval(() => {
      if (!document.hidden) void reload();
    }, 30000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [open, onAccessRevoked]);

  async function update(action: 'preview_crew_invite' | 'preview_crew_sharing', args: Record<string, string | boolean | null>) {
    if (!supabase || updating.current) return;
    updating.current = true;
    changes.current++;
    setBusy(true);
    setError('');
    try {
      const { data, error: failure } = await supabase.rpc(action, args);
      if (failure) throw failure;
      if (!data) {
        onAccessRevoked();
        return;
      }
      setBoard(data);
      if (action === 'preview_crew_invite') setEmail('');
      else setNickname('');
    } catch (cause) {
      setError(typeof cause === 'object' && cause && 'message' in cause && typeof cause.message === 'string'
        ? cause.message : 'Unable to update the private crew.');
    } finally {
      updating.current = false;
      setBusy(false);
    }
  }

  const tieBreaker = ranking === 'minutes' ? 'destinations' : 'minutes';
  const entries = [...(board?.entries ?? [])].sort((a, b) =>
    b[ranking] - a[ranking] || b[tieBreaker] - a[tieBreaker] || a.nickname.localeCompare(b.nickname));
  return (
    <section className="mb-8">
      <details className="rounded-2xl border border-gold/15 bg-[#0a111f] p-4 sm:p-6" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer font-medium text-gold">Crew leaderboard</summary>
        {open && <div className="mt-4 space-y-4 text-sm">
          {!board && !error && <p role="status">Checking crew access…</p>}
          {board?.role === 'owner' && <section>
            <h2 className="font-semibold">Approved testers</h2>
            <p className="mb-2">Approve the email they use to sign in with Google.</p>
            <form className="flex flex-wrap gap-2" onSubmit={event => {
              event.preventDefault();
              void update('preview_crew_invite', { p_email: email, p_approve: true });
            }}>
              <input aria-label="Tester email" type="email" maxLength={254} required className="rounded bg-navy px-2 py-1" value={email} onChange={event => setEmail(event.target.value)} />
              <button type="submit" className="text-gold disabled:opacity-50" disabled={busy}>Approve tester</button>
            </form>
            <ul className="mt-2 divide-y divide-gold/15">
              {board.invitations.map(invite => <li key={invite} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="break-all">{invite}</span>
                <button type="button" className="text-gold disabled:opacity-50"
                  disabled={busy} aria-label={`Remove access for ${invite}`}
                  onClick={() => void update('preview_crew_invite', { p_email: invite, p_approve: false })}>Remove access</button>
              </li>)}
            </ul>
          </section>}
          {board && <section>
            <h2 className="font-semibold">Crew competition</h2>
            {board.nickname ? <>
              <p className="mb-2">Sharing as {board.nickname}.<button type="button" className="ml-2 text-gold underline disabled:opacity-50"
                disabled={busy} onClick={() => void update('preview_crew_sharing', { p_nickname: null })}>Stop sharing</button></p>
              <label>Rank by{' '}
                <select className="rounded bg-navy p-1" value={ranking} onChange={event => setRanking(event.target.value === 'minutes' ? 'minutes' : 'destinations')}>
                  <option value="minutes">Focus time</option>
                  <option value="destinations">Unique destinations</option>
                </select>
              </label>
              <table className="mt-2 w-full text-left">
                <thead><tr className="border-b border-gold/20"><th scope="col">Traveler</th><th scope="col">Focus minutes</th><th scope="col">Destinations</th></tr></thead>
                <tbody>
                  {entries.map((entry, index) => <tr key={`${entry.nickname}:${index}`} className="border-b border-gold/10">
                    <th scope="row" className="py-2 font-normal">{entry.nickname}{entry.is_you && ' (you)'}</th>
                    <td>{entry.minutes}</td><td>{entry.destinations}</td>
                  </tr>)}
                </tbody>
              </table>
            </> : <>
              <p className="mb-2">Opt in to share your nickname, focus minutes, and unique destination count with the crew. Only flights synced after you opt in count.</p>
              <form className="flex flex-wrap gap-2" onSubmit={event => {
                event.preventDefault();
                void update('preview_crew_sharing', { p_nickname: nickname });
              }}>
                <input aria-label="Competition nickname" className="rounded bg-navy px-2 py-1" value={nickname}
                  onChange={event => setNickname(event.target.value)} required minLength={2} maxLength={28} />
                <button className="text-gold disabled:opacity-50" disabled={busy}>Join competition</button>
              </form>
            </>}
          </section>}
          {error && <p role="alert">{error}</p>}
        </div>}
      </details>
    </section>
  );
}
