import { useEffect, useState, type InputHTMLAttributes } from "react";
import { useI18n } from "../i18n/I18nContext";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onChange: (value: number) => void;
};

/** Number input that keeps the typed text, accepts a decimal comma and ignores empty input. */
export function NumberField({ value, onChange, onBlur, ...rest }: Props) {
  const fi = useI18n().lang === "fi";
  const shown = fi ? String(value).replace(".", ",") : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  const commit = () => {
    const parsed = Number(text.trim().replace(",", "."));
    if (text.trim() !== "" && Number.isFinite(parsed)) onChange(parsed);
    else setText(shown);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        commit();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}
