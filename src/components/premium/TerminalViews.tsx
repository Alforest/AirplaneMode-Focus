export default function TerminalViews<View extends string>({ label, views, value, onChange }: {
  label: string;
  views: readonly { value: View; label: string }[];
  value: View;
  onChange: (view: View) => void;
}) {
  return (
    <div role="group" aria-label={label} className="mb-4 flex flex-wrap gap-1 rounded-xl border border-gold/15 bg-[#080c16] p-1">
      {views.map(view => (
        <button key={view.value} type="button" aria-pressed={value === view.value} onClick={() => onChange(view.value)}
          className={`min-h-10 flex-1 whitespace-nowrap rounded-lg px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${value === view.value ? 'bg-gold/15 font-semibold text-gold' : 'text-muted-white/65 hover:bg-white/5 hover:text-muted-white'}`}>
          {view.label}
        </button>
      ))}
    </div>
  );
}
