import React from 'react';
import { FileText } from 'lucide-react';
import { useWorkspace } from '../store/useWorkspaceStore.ts';

export const PageFilmstrip: React.FC = () => {
  const { state, dispatch } = useWorkspace();
  if (state.pages.length === 0) return null;

  return (
    <aside className="filmstrip" aria-label="Pages">
      <div className="filmstrip-header">
        <span>Pages</span>
        <span>{state.pages.length}</span>
      </div>
      <div className="filmstrip-list">
        {state.pages.map((page) => {
          const active = page.id === state.activePageId;
          return (
            <button
              key={page.id}
              className={`thumb-card ${active ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'SET_ACTIVE_PAGE', pageId: page.id })}
            >
              <div className="thumb-img-wrap">
                {page.thumbnailUrl ? (
                  <img src={page.thumbnailUrl} alt={page.label} loading="lazy" />
                ) : (
                  <FileText size={24} color="#64748b" />
                )}
              </div>
              <div className="thumb-meta">
                <span className="thumb-name">{page.label}</span>
                {page.panels.length > 0 && (
                  <span className="badge-count">{page.panels.length}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
