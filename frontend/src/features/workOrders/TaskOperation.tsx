import { stoneSummary } from "./stoneSummary";
import { label } from "./domain";
import type { Dict } from "./domain";
import { useTranslation, localizeText } from "../../i18n/LocalizedText";
import { readLanguage } from "../../i18n/LanguageProvider";

export interface TaskItem {
  line_id: string;
  index: number;
  stone_type: string;
  description: string;
  size: string;
  shape?: string;
  grade?: string;
  quantity: string;
  unit: string;
}

export function taskItemText(
  item: TaskItem,
  t = (text: string) => localizeText(text, readLanguage()),
): string {
  return `${t("石料")} ${item.index} · ${stoneSummary(item)}`;
}

/** Keep task identity/links intact; show the business target, never its raw ID. */
export default function TaskOperation({ task }: { task: Dict }) {
  const t = useTranslation();
  const items = (task.task_items || []) as TaskItem[];
  return (
    <div className="cell-stack">
      <strong>
        {String(task.label || "")
          .split(" · ")
          .map((part, index) => (index === 0 ? t(part) : part))
          .join(" · ")}
      </strong>
      {items.map((item) => (
        <span
          className="cell-meta task-item-detail stone-summary"
          title={taskItemText(item, t)}
          key={item.line_id}
        >
          {taskItemText(item, t)}
        </span>
      ))}
    </div>
  );
}
