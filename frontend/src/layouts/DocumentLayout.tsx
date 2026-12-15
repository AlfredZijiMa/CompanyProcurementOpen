import { translateUiText } from "../i18n/LocalizedText";
import { LocalizedText } from "../i18n/LocalizedText";
import { LanguageSwitch } from "../i18n/LanguageProvider";
import { Outlet, useParams } from "react-router-dom";
import { BrandLogo } from "../components/BrandLogo";

/** Independent HTML document, not an iframe and not a second source of data. */
export default function DocumentLayout() {
  const { id } = useParams();
  return (
    <div className="document-layout">
      <a className="skip-link" href="#document-main">
        <LocalizedText text={"跳至申请表内容"} />
      </a>
      <header className="document-topbar">
        <BrandLogo />
        <span>
          {id ? translateUiText("完整申請表 · 唯讀展示") : translateUiText("新建石料查詢工單")}
        </span>
        <LanguageSwitch />
      </header>
      <main id="document-main" tabIndex={-1} className="document-main">
        <Outlet />
      </main>
      <footer className="document-footer">
        <p>
          <LocalizedText
            text={"FACET · 以已保存及提交的工单版本为准；展示、打印或关闭本页不会提交工单。"}
          />
        </p>
      </footer>
    </div>
  );
}
