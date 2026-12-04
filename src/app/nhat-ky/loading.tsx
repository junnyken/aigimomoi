export default function DiaryLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Đang tải nhật ký ăn uống">
      <div className="rounded-3xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] p-6 space-y-4">
        <div className="h-7 w-72 max-w-full rounded-xl bg-[var(--color-surface-raised)] animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-[var(--color-surface-raised)] animate-pulse" />
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-24 rounded-2xl border border-[var(--color-border-subtle)] bg-[var(--color-surface-white)] animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}
