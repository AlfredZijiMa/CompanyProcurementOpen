import { DetailsSummary } from "../../components/DetailsDisclosure";
import { LocalizedText } from "../../i18n/LocalizedText";
import { useEffect, useState, type ReactNode } from "react";

/** Keep every record available; keep actionable work visible, allow historical records to be collapsed manually. */
export default function WorkRecord({
  active,
  title,
  children,
}: {
  active: boolean;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  if (active)
    return (
      <section className="work-record">
        <div className="work-record-heading">
          {title}
          <span>
            <LocalizedText text={"本次可处理"} />
          </span>
        </div>
        {children}
      </section>
    );
  return (
    <details className="work-record" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <DetailsSummary>
        {title}
        <span>
          <LocalizedText text={"查看资料与其他操作"} />
        </span>
      </DetailsSummary>
      {children}
    </details>
  );
}
