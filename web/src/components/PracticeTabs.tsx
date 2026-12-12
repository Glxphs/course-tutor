import { Link } from 'react-router-dom';

export const practiceViews = [['builder', 'Build a set'], ['topic', 'By topic'], ['papers', 'Papers & exercises']] as const;
export type PracticeView = typeof practiceViews[number][0] | 'mistakes';

/** The one row of tabs shared by the Practice page and the mistake notebook. */
export function PracticeTabs({ id, view, select }: { id: string; view: PracticeView; select?: (view: PracticeView) => void }) {
  const root = `/c/${encodeURIComponent(id)}`;
  return <div className='view-switch practice-tabs' role='group' aria-label='Practice mode'>
    {practiceViews.map(([key, label]) => select
      ? <button key={key} aria-pressed={view === key} onClick={() => select(key)}>{label}</button>
      : <Link key={key} to={`${root}/practice${key === 'builder' ? '' : `?view=${key}`}`}>{label}</Link>)}
    <Link to={`${root}/review`} aria-current={view === 'mistakes' ? 'page' : undefined}>Mistakes</Link>
  </div>;
}
