import type { ReactNode } from "react";
import { LocalizedText } from "../i18n/LocalizedText";
export function PageHeader({
  title,
  subtitle,
  actions,
  leading,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  leading?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="page-heading-title">
          {leading}
          <h1>
            <LocalizedText text={title} />
          </h1>
        </div>
        {subtitle && (
          <p>
            <LocalizedText text={subtitle} />
          </p>
        )}
      </div>
      <div>{actions}</div>
    </div>
  );
}
