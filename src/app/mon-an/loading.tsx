export default function RecipesCatalogLoading() {
  return (
    <div className="w-full flex flex-col gap-6" aria-busy="true" aria-label="Đang tải danh sách món ăn">
      <section className="rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] p-6 md:p-8 space-y-4">
        <div className="h-4 w-36 rounded-full bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="h-8 w-72 max-w-full rounded-xl bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="h-11 max-w-2xl rounded-2xl bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="flex flex-wrap gap-2 pt-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-9 w-28 rounded-2xl bg-[var(--color-surface-raised)] animate-pulse" />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            className="h-80 rounded-2xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] overflow-hidden"
          >
            <div className="h-48 w-full bg-[var(--color-surface-raised)] animate-pulse" />
            <div className="p-5 space-y-3">
              <div className="h-5 w-3/4 rounded-lg bg-[var(--color-surface-raised)] animate-pulse" />
              <div className="h-4 w-full rounded bg-[var(--color-surface-subtle)] animate-pulse" />
              <div className="h-4 w-1/2 rounded bg-[var(--color-surface-subtle)] animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
