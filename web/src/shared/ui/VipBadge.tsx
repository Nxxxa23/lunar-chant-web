export function VipBadge({ className }: { className?: string }) {
  return (
    <span
      className={[
        'flex items-center justify-center rounded-full border border-amber-100/70 bg-[linear-gradient(135deg,#fff7ad,#f6bd35_45%,#9a5a08)] font-black text-[#432407] shadow-[0_8px_22px_rgba(214,150,34,0.38),inset_0_1px_0_rgba(255,255,255,0.72)]',
        className,
      ].join(' ')}
      aria-label="VIP"
      title="VIP"
    >
      V
    </span>
  )
}
