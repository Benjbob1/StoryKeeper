export function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <button className="btn btn-large" onClick={() => onChange(page - 1)} disabled={page === 0}>← Previous page</button>
      <span aria-live="polite">Page {page + 1} of {pages}</span>
      <button className="btn btn-large" onClick={() => onChange(page + 1)} disabled={page === pages - 1}>Next page →</button>
    </nav>
  );
}

/** Loading, error and empty states shared by the tablet lists. Returns null when there is content to show. */
export function ListState({ loading, error, empty, emptyText }: { loading: boolean; error: string; empty: boolean; emptyText: string }) {
  if (loading) return <p className="state muted" aria-live="polite">Loading…</p>;
  if (error) return <p className="state alert" role="alert">{error}</p>;
  if (empty) return <p className="state note">{emptyText}</p>;
  return null;
}
