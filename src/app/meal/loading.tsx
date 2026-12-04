export default function MealBuilderLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Đang tải bảng ghép mâm cơm">
      <section className="rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] p-6 space-y-3">
        <div className="h-4 w-40 rounded-full bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="h-8 w-80 max-w-full rounded-xl bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="flex flex-wrap gap-2 pt-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-9 w-32 rounded-xl bg-[var(--color-surface-raised)] animate-pulse" />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-96 rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] overflow-hidden"
          >
            <div className="h-11 border-b border-[var(--color-border-subtle)] bg-[var(--color-surface-raised)] animate-pulse" />
            <div className="h-44 bg-[var(--color-surface-subtle)] animate-pulse" />
            <div className="p-4 space-y-3">
              <div className="h-5 w-4/5 rounded bg-[var(--color-surface-raised)] animate-pulse" />
              <div className="h-4 w-2/3 rounded bg-[var(--color-surface-subtle)] animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
