import { useEffect, useState } from "react";
import { Form, Switch } from "antd";
import { useTranslation } from "../../i18n/LocalizedText";
import { remainingSplitWeight } from "./autoSplit";

export default function LotAutoBalance({
  index,
  onMode,
  onUserChange,
}: {
  index: number;
  onMode: (auto: boolean) => void;
  onUserChange: () => void;
}) {
  const form = Form.useFormInstance();
  const t = useTranslation();
  // Existing manually entered weights stay intact until the user enables calculation.
  const [auto, setAuto] = useState(
    () =>
      !(form.getFieldValue(["lots", index, "splits"]) || []).some(
        (s: { weight?: unknown }) => s.weight != null && s.weight !== "",
      ),
  );
  const lot = Form.useWatch(["lots", index], form);
  useEffect(() => onMode(auto), [auto, onMode]);
  useEffect(() => {
    if (!auto || !lot?.splits?.length) return;
    const last = lot.splits.length - 1;
    const weight = remainingSplitWeight(
      lot.received,
      lot.returned,
      lot.splits.slice(0, last).map((s: { weight?: unknown }) => s?.weight),
    );
    const value = weight === undefined || weight === "0" ? undefined : weight;
    if (lot.splits[last]?.weight !== value)
      form.setFieldValue(["lots", index, "splits", last, "weight"], value);
  }, [auto, lot, index, form]);
  return (
    <div className="lf-auto-mode">
      <Switch
        checked={auto}
        onChange={(value) => {
          setAuto(value);
          onMode(value);
          onUserChange();
        }}
        aria-label={t("自动计算最后一行用量")}
      />
      <span>{t("自动计算最后一行用量")}</span>
      <p className="muted">
        {t(
          auto
            ? "一个尺寸时自动填入全部留用量；多个尺寸时，只填写前面各行，最后一行自动补足。"
            : "当前保留手填用量；开启后将重新计算最后一行。",
        )}
      </p>
    </div>
  );
}
