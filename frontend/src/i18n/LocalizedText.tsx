import { Converter } from "opencc-js/t2cn";
import { readLanguage, useLanguage } from "./LanguageProvider";
import english from "../../../backend/app/locales/en.json";
import chineseCopy from "../../../backend/app/locales/zh-CN.json";
import { Children } from "react";
import { Tag, type TagProps } from "antd";

export const simplify = Converter({ from: "tw", to: "cn" });
const catalog: Record<string, string> = english;
const chineseCatalog: Record<string, string> = chineseCopy;
// Server-generated numeric notices must use the same catalog as static labels.
// Only numeric substitutions are inferred; filenames and business values are not translated.
const numericMessages = Object.entries(catalog)
  .filter(([key]) => /\{\w+\}/.test(key))
  .map(([key, value]) => {
    const names = [...key.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
    const pattern = key
      .split(/\{\w+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("(\\d+(?:\\.\\d+)?)");
    return { pattern: new RegExp(`^${pattern}$`), names, value };
  });
export function localizeText(text: string, language: string): string {
  const chinese = simplify(text);
  if (language !== "en-SG") {
    const trimmed = chinese.trim();
    return chineseCatalog[trimmed] ? chinese.replace(trimmed, chineseCatalog[trimmed]) : chinese;
  }
  if (catalog[chinese]) return catalog[chinese];
  const trimmed = chinese.trim();
  if (catalog[trimmed]) return chinese.replace(trimmed, catalog[trimmed]);
  for (const { pattern, names, value } of numericMessages) {
    const match = trimmed.match(pattern);
    if (match)
      return chinese.replace(
        trimmed,
        value.replace(/\{(\w+)\}/g, (slot, name) => match[names.indexOf(name) + 1] ?? slot),
      );
  }
  return chinese;
}
/** Text only: never translates form values, identifiers or API payloads. */
export function LocalizedText({ text }: { text: string }) {
  const { language } = useLanguage();
  return <>{localizeText(text, language)}</>;
}

export function useTranslation() {
  const { language } = useLanguage();
  return (text: string, values: Record<string, unknown> = {}) =>
    localizeText(text, language).replace(/\{(\w+)\}/g, (match, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
}

/** For presentation helpers outside React hooks. Do not use for persisted values. */
export function translateUiText(text: string, values: Record<string, unknown> = {}): string {
  return localizeText(text, readLanguage()).replace(/\{(\w+)\}/g, (match, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : match,
  );
}

/** Translate server labels at render time; never mutate API values or status codes. */
export function LocalizedTag({ children, ...props }: TagProps) {
  const translate = useTranslation();
  return (
    <Tag {...props}>
      {Children.map(children, (child) => (typeof child === "string" ? translate(child) : child))}
    </Tag>
  );
}

export function translateValue<T>(value: T, translate: (text: string) => string): T {
  return (typeof value === "string" ? translate(value) : value) as T;
}
