import type { Dict } from "./domain";
export interface TaskOrderGroup {
  id: string;
  number: string;
  title: string;
  source_reference: string;
  tasks: Dict[];
}
export function groupTasks(tasks: Dict[]): TaskOrderGroup[] {
  const groups = new Map<string, TaskOrderGroup>();
  for (const task of tasks) {
    const id = String(task.order_id);
    if (!groups.has(id))
      groups.set(id, {
        id,
        number: String(task.number),
        title: String(task.title),
        source_reference: String(task.source_reference || ""),
        tasks: [],
      });
    groups.get(id)!.tasks.push(task);
  }
  return [...groups.values()];
}

/** Merge repeated descriptions for display, leaving underlying tasks untouched. */
export function summarizeTasks(tasks: Dict[]): Dict[] {
  const summaries = new Map<string, Dict>();
  for (const task of tasks) {
    const key = String(task.label || "");
    const previous = summaries.get(key);
    const combined = [
      ...((previous?.task_items || []) as Dict[]),
      ...((task.task_items || []) as Dict[]),
    ];
    summaries.set(key, {
      ...task,
      id: key,
      task_items: [...new Map(combined.map((item) => [String(item.line_id), item])).values()],
      assignee: [
        ...new Set(
          [...((previous?.assignees as string[]) || []), String(task.assignee || "")].filter(Boolean),
        ),
      ].join("、"),
      assignees: [
        ...new Set(
          [...((previous?.assignees as string[]) || []), String(task.assignee || "")].filter(Boolean),
        ),
      ],
      room: [
        ...new Set([...((previous?.rooms as string[]) || []), String(task.room || "")].filter(Boolean)),
      ].join(" / "),
      rooms: [
        ...new Set([...((previous?.rooms as string[]) || []), String(task.room || "")].filter(Boolean)),
      ],
      waiting_days: Math.max(Number(previous?.waiting_days || 0), Number(task.waiting_days || 0)),
      overdue: previous?.overdue === true || task.overdue === true,
    });
  }
  return [...summaries.values()];
}

export function inboxTaskSections(tasks: Dict[]) {
  const receipts = new Map<string, Dict[]>();
  const other: Dict[] = [];
  for (const task of tasks) {
    if (task.action !== "fulfil_receive") {
      other.push(task);
      continue;
    }
    const key = String(task.target_id);
    const batch = receipts.get(key);
    if (batch) batch.push(task);
    else receipts.set(key, [task]);
  }
  const batches = Array.from(receipts.values(), (batch) => summarizeTasks(batch)[0]).sort(
    (a, b) => Number(a.batch_number) - Number(b.batch_number),
  );
  return {
    other: summarizeTasks(other),
    batches,
    longestWait: batches.reduce((days, b) => Math.max(days, Number(b.waiting_days)), 0),
  };
}
