import { pct, ProgressBar } from './Common';

export function Mastery({ score, chapter, name }: { score?: number | null; chapter?: boolean; name: string }) {
  const label = chapter ? 'Chapter mastery' : 'Course mastery';
  return <div className='mastery-meter'>
    <div><span>{label}</span><strong>{pct(score ?? 0)}</strong></div>
    <ProgressBar value={score ?? 0} label={`${name}: ${label}`} />
  </div>;
}
