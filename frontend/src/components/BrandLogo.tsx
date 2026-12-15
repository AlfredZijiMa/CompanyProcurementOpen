export function BrandLogo({
  compact = false,
  className = "",
  englishOnly = false,
}: {
  compact?: boolean;
  className?: string;
  englishOnly?: boolean;
}) {
  return (
    <span className={`facet-logo ${compact ? "compact" : ""} ${className}`.trim()}>
      <img src="/assets/brand/mark.svg" width="48" height="48" alt={compact ? "FACET" : ""} />
      {!compact && (
        <span className="brand-type">
          {!englishOnly && <span lang="zh-CN">棱光珠宝</span>}
          <span lang="en">FACET</span>
        </span>
      )}
    </span>
  );
}
