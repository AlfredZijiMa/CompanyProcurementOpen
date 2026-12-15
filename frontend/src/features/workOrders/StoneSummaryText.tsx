import { stoneSummary } from "./stoneSummary";

export default function StoneSummary({ stone }: { stone: unknown }) {
  const summary = stoneSummary(stone);
  return (
    <span className="stone-summary" title={summary}>
      {summary}
    </span>
  );
}
