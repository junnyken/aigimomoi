export default function CalorieCalculatorLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Đang tải công cụ tính Calo và TDEE">
      <div className="rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] p-6 space-y-3">
        <div className="h-4 w-44 rounded-full bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="h-8 w-96 max-w-full rounded-xl bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="h-4 w-2/3 rounded bg-[var(--color-surface-subtle)] animate-pulse" />
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 h-80 rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] animate-pulse" />
        <div className="lg:col-span-7 h-80 rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] animate-pulse" />
      </div>
    </div>
  );
}
