/** The header PO is distinct from each stone line's order reference. */
export default function PoReference({ value }: { value: unknown }) {
  const reference = String(value ?? "").trim();
  return reference ? (
    <span className="po-reference">
      <span className="po-reference-label">PO</span>
      <strong>{reference}</strong>
    </span>
  ) : (
    <span>—</span>
  );
}
