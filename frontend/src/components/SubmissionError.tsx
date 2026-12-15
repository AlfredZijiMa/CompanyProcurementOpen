import { useEffect, useRef } from "react";
import { Alert, type AlertProps } from "antd";
import { useTranslation } from "../i18n/LocalizedText";

/** Keep failed submissions visible and keyboard accessible, including long forms. */
export default function SubmissionError(props: AlertProps) {
  const translate = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "center", behavior: "instant" });
    ref.current?.focus({ preventScroll: true });
  }, [props.message, props.description]);
  return (
    <div ref={ref} tabIndex={-1} className="submission-error">
      <Alert
        {...props}
        message={typeof props.message === "string" ? translate(props.message) : props.message}
        description={
          typeof props.description === "string" ? translate(props.description) : props.description
        }
        type="error"
        role="alert"
        showIcon
      />
    </div>
  );
}
