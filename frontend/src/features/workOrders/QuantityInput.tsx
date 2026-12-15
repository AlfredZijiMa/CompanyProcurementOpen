import { Form, InputNumber } from "antd";
import type { InputNumberProps } from "antd";
import { stoneQuantityPrecision } from "./quantity";

/** Observe the unit independently so changing it also updates the input precision. */
export default function QuantityInput({
  unitPath,
  resolveUnit,
  ...props
}: InputNumberProps & {
  unitPath: (string | number)[];
  resolveUnit?: (value: unknown) => unknown;
}) {
  const form = Form.useFormInstance();
  const watched = Form.useWatch(unitPath, form);
  const value = watched ?? form.getFieldValue(unitPath);
  const precision = stoneQuantityPrecision(resolveUnit ? resolveUnit(value) : value);
  const min = precision === 0 && Number(props.min) > 0 && Number(props.min) < 1 ? 1 : props.min;
  return <InputNumber {...props} min={min} precision={precision} />;
}
