import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ConfigProvider, Button } from "antd";
import zhCN from "antd/locale/zh_CN";
import enGB from "antd/locale/en_GB";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import "dayjs/locale/en-gb";
import { facetTheme } from "../theme/facet";

export type Language = "zh-CN" | "en-SG";
export const LANGUAGE_KEY = "facet.language";
export function readLanguage(): Language {
  try {
    return localStorage.getItem(LANGUAGE_KEY) === "en-SG" ? "en-SG" : "zh-CN";
  } catch {
    return "zh-CN";
  }
}
const Context = createContext({
  language: "zh-CN" as Language,
  setLanguage: (_: Language) => {},
  t: (zh: string, _en: string) => zh,
});
export const useLanguage = () => useContext(Context);
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, update] = useState<Language>(readLanguage);
  const setLanguage = (value: Language) => {
    update(value);
    try {
      localStorage.setItem(LANGUAGE_KEY, value);
    } catch {
      /* Session-only when storage is unavailable. */
    }
  };
  useEffect(() => {
    document.documentElement.lang = language;
    document.cookie = `facet_language=${language}; Path=/; SameSite=Lax; Max-Age=31536000`;
    document.title = language === "zh-CN" ? "FACET · 石料工单平台" : "FACET · Stone Procurement";
    dayjs.locale(language === "zh-CN" ? "zh-cn" : "en-gb");
  }, [language]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === LANGUAGE_KEY || event.key === null) update(readLanguage());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return (
    <Context.Provider value={{ language, setLanguage, t: (zh, en) => (language === "zh-CN" ? zh : en) }}>
      <ConfigProvider locale={language === "zh-CN" ? zhCN : enGB} theme={facetTheme}>
        {children}
      </ConfigProvider>
    </Context.Provider>
  );
}
export function LanguageSwitch() {
  const { language, setLanguage } = useLanguage();
  return (
    <Button
      className="language-switch"
      aria-label={language === "zh-CN" ? "Switch to English" : "切换为简体中文"}
      onClick={() => setLanguage(language === "zh-CN" ? "en-SG" : "zh-CN")}
    >
      <span lang={language === "zh-CN" ? "en" : "zh-CN"}>
        {language === "zh-CN" ? "English" : "简体中文"}
      </span>
    </Button>
  );
}
