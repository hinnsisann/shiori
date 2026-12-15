import { memo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Workspace } from '@shiori/core';
import { useRepo } from '../app/context';
import { useOcean } from './actions';
import { ingredientLabel } from './CraftBench';
import { openProposals } from './CraftPanels';
import type { Item } from './useWorld';

const SHOWN = 8;

/**
 * What lies on the bench, seen from the space. The work itself is done in the studio, where
 * there is room for it; only its buttons answer here, so the space can be dragged across it.
 */
export const BenchCard = memo(function BenchCard({ item, workspace }: { item: Item; workspace: Workspace }) {
  const repo = useRepo();
  const { world, openBench } = useOcean();
  const runs = useLiveQuery(() => repo.db.craftRuns.where('workspaceId').equals(workspace.id).toArray(), [repo, workspace.id]);
  const ingredients = workspace.craft?.ingredients ?? [];
  const proposals = openProposals(runs ?? []);
  return (
    <section className="bench bench-card" aria-label={`作業台 ${workspace.name}`} style={{ left: item.x - item.w / 2, top: item.y - item.h / 2, width: item.w, height: item.h }}>
      <header className="bench-head">
        <h3>作業台</h3>
        <button type="button" className="primary ui" onClick={() => void openBench(workspace.id)}>
          作業台を開く
        </button>
      </header>
      <div className="bench-card-columns">
        <div>
          <h4>材料（{ingredients.length}）</h4>
          <ul>
            {ingredients.slice(0, SHOWN).map((i) => (
              <li key={i.id}>{ingredientLabel(world, i)}</li>
            ))}
          </ul>
          {ingredients.length > SHOWN && <p className="muted">ほか{ingredients.length - SHOWN}件</p>}
        </div>
        <div>
          <h4>生まれた可能性（{proposals.length}）</h4>
          <ul>
            {proposals.slice(0, SHOWN).map(({ p }) => (
              <li key={p.id}>
                <strong>{p.title || '（無題）'}</strong>
                {p.summary && <span>{p.summary}</span>}
              </li>
            ))}
          </ul>
          {proposals.length > SHOWN && <p className="muted">ほか{proposals.length - SHOWN}件</p>}
        </div>
      </div>
    </section>
  );
});
