import { translateValue } from "../../i18n/LocalizedText";
import { useTranslation } from "../../i18n/LocalizedText";
import { Alert, Card, Result, Spin } from "antd";
import { ArrowRightOutlined } from "@ant-design/icons";
import { Link, Navigate, useParams } from "react-router-dom";
import type { Metadata } from "./domain";
import { workspaceGroups } from "./navigation";
import { useMetadata } from "./WorkMetadata";

export function WorkOverview({ meta }: { meta: Metadata }) {
  const translateUi = useTranslation();

  return (
    <section className="work-overview section-card" aria-label={translateUi("依职责显示的作业功能")}>
      <div className="work-overview-heading">
        <h2>{translateUi(meta.is_admin ? "業務功能總覽" : "我的作業功能")}</h2>
        <span className="muted">
          {translateUi(
            meta.is_admin
              ? "查閱各主題的作業；人員與授權由系統管理維護。"
              : "依你的授權顯示；從待辦開啟工單即可接續處理。",
          )}
        </span>
      </div>
      <div className="work-overview-grid">
        {workspaceGroups(meta.workspaces).map((group) => (
          <Card key={group.key} size="small" title={translateValue(group.label, translateUi)}>
            <ul className="work-topic-links">
              {group.spaces.map((s) => (
                <li key={s.id}>
                  <Link to={`/workspaces/${s.id}`}>
                    <span>{translateUi(s.label)}</span>
                    <ArrowRightOutlined aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </section>
  );
}

export default function WorkspacePage() {
  const translateUi = useTranslation();

  const { workspace } = useParams();
  const { meta, error } = useMetadata();
  if (error) return <Alert type="error" message={translateValue(error, translateUi)} />;
  if (!meta) return <Spin />;
  if (!meta.workspaces.some((w) => w.id === workspace))
    return <Result status="403" title={translateUi("此功能不属于你的职责")} />;
  return (
    <Navigate
      replace
      to={`${meta.is_admin ? "/work-monitor" : "/"}?category=${encodeURIComponent(workspace!)}`}
    />
  );
}
