import { forwardRef, useImperativeHandle, useRef, type ChangeEvent, type FocusEvent } from "react";
import { DatePicker, Input, type InputProps, type InputRef, type GetRef } from "antd";
import dayjs from "dayjs";

/** Display calendar dates consistently while keeping existing ISO string form values. */
const CalendarInput = forwardRef<InputRef, InputProps>(function CalendarInput(props, ref) {
  const picker = useRef<GetRef<typeof DatePicker>>(null);
  useImperativeHandle(ref, () => ({
    focus: () => picker.current?.focus(),
    blur: () => picker.current?.blur(),
    input: picker.current?.nativeElement?.querySelector("input") || null,
    nativeElement: picker.current?.nativeElement!,
    select: () => picker.current?.nativeElement?.querySelector("input")?.select(),
    setSelectionRange: (start, end, direction) =>
      picker.current?.nativeElement?.querySelector("input")?.setSelectionRange(start, end, direction),
  }));
  const {
    value,
    defaultValue,
    onChange,
    type,
    min,
    max,
    id,
    disabled,
    readOnly,
    onBlur,
    onFocus,
    className,
    style,
    size,
    status,
  } = props;
  const parse = (v: unknown) => (v && dayjs(String(v)).isValid() ? dayjs(String(v)) : null);
  const time = type === "datetime-local";
  return (
    <DatePicker
      ref={picker}
      id={id}
      value={value === undefined ? undefined : parse(value)}
      defaultValue={parse(defaultValue)}
      format={time ? "YYYY/MM/DD HH:mm" : "YYYY/MM/DD"}
      placeholder={time ? "yyyy/mm/dd hh:mm" : "yyyy/mm/dd"}
      showTime={time ? { format: "HH:mm" } : false}
      minDate={parse(min) || undefined}
      maxDate={parse(max) || undefined}
      disabled={disabled}
      inputReadOnly={readOnly}
      onBlur={(e) => onBlur?.(e as FocusEvent<HTMLInputElement>)}
      onFocus={(e) => onFocus?.(e as FocusEvent<HTMLInputElement>)}
      aria-label={props["aria-label"]}
      aria-describedby={props["aria-describedby"]}
      aria-required={props["aria-required"]}
      aria-invalid={props["aria-invalid"]}
      className={className}
      style={{ width: "100%", ...style }}
      size={size}
      status={status}
      onChange={(date) => {
        const v = date ? date.format(time ? "YYYY-MM-DDTHH:mm" : "YYYY-MM-DD") : "";
        onChange?.({
          target: { value: v },
          currentTarget: { value: v },
        } as ChangeEvent<HTMLInputElement>);
      }}
    />
  );
});
const DateAwareInput = forwardRef<InputRef, InputProps>(function DateAwareInput(props, ref) {
  return props.type === "date" || props.type === "datetime-local" ? (
    <CalendarInput {...props} ref={ref} />
  ) : (
    <Input {...props} ref={ref} />
  );
});
export default Object.assign(DateAwareInput, {
  TextArea: Input.TextArea,
  Search: Input.Search,
  Password: Input.Password,
  Group: Input.Group,
  OTP: Input.OTP,
});
