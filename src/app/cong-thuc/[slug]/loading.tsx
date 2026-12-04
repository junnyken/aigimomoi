export default function RecipeDetailLoading() {
  return (
    <div className="flex flex-col gap-6 sm:gap-8 pb-12" aria-busy="true" aria-label="Đang tải chi tiết công thức">
      <div className="h-4 w-64 max-w-full rounded bg-[var(--color-surface-raised)] animate-pulse" />

      <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr] lg:items-center">
        <div className="rounded-3xl bg-[var(--color-surface-raised)] aspect-[4/3] animate-pulse" />
        <div className="space-y-4">
          <div className="h-6 w-28 rounded-full bg-[var(--color-surface-raised)] animate-pulse" />
          <div className="h-9 w-5/6 rounded-xl bg-[var(--color-surface-raised)] animate-pulse" />
          <div className="h-20 w-full rounded-2xl bg-[var(--color-surface-white)] border border-[var(--color-border-subtle)] animate-pulse" />
          <div className="flex gap-3">
            <div className="h-11 flex-1 rounded-2xl bg-[var(--color-surface-raised)] animate-pulse" />
            <div className="h-11 w-32 rounded-2xl bg-[var(--color-surface-white)] border border-[var(--color-border-subtle)] animate-pulse" />
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 h-72 rounded-3xl bg-[var(--color-surface-white)] border border-[var(--color-border-subtle)] animate-pulse" />
        <div className="lg:col-span-7 h-72 rounded-3xl bg-[var(--color-surface-white)] border border-[var(--color-border-subtle)] animate-pulse" />
      </div>
    </div>
  );
}
