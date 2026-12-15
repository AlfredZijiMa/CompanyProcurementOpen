import { expect, it } from "vitest";
import { groupTasks, inboxTaskSections, summarizeTasks } from "./groupTasks";
it("keeps the header PO independently of task numbers and titles", () => {
  const groups = groupTasks([
    { order_id: "1", number: "IQ-1", title: "Request", source_reference: "PO001" },
  ]);
  expect(groups[0]).toMatchObject({ number: "IQ-1", source_reference: "PO001" });
  expect(groupTasks([{ order_id: "2", number: "IQ-2", title: "Old" }])[0].source_reference).toBe("");
});

it("counts receipt batches independently of delivery note and number of assignees", () => {
  const receipt = {
    action: "fulfil_receive",
    label: "待石房驗收 · 1",
    delivery_number: "1",
    waiting_days: 2,
  };
  const tasks = [
    { ...receipt, target_id: "b", batch_number: 2, waiting_days: 5 },
    { ...receipt, target_id: "a", batch_number: 1, assignee: "A" },
    { ...receipt, target_id: "a", batch_number: 1, assignee: "B" },
    { action: "fulfil_dispatch", label: "待登記送貨", waiting_days: 9 },
  ];
  const { other, batches, longestWait } = inboxTaskSections(tasks);
  expect(other.map((task) => task.action)).toEqual(["fulfil_dispatch"]);
  expect(batches.map((batch) => batch.target_id)).toEqual(["a", "b"]);
  expect(batches[0].assignees).toEqual(["A", "B"]);
  expect(longestWait).toBe(5);
});
it("groups by order ID without losing action targets, people or task order", () => {
  const tasks = [
    { id: "a", order_id: "one", number: "N1", title: "First", target_id: "crystal", user_id: 1 },
    { id: "b", order_id: "two", number: "N2", title: "Second", target_id: "gem", user_id: 1 },
    { id: "c", order_id: "one", number: "N1", title: "First", target_id: "diamond", user_id: 2 },
  ];
  const groups = groupTasks(tasks);
  expect(groups.map((g) => g.id)).toEqual(["one", "two"]);
  expect(groups[0].tasks).toEqual([tasks[0], tasks[2]]);
  expect(groups[1].tasks).toEqual([tasks[1]]);
  expect(groupTasks(tasks.filter((t) => t.user_id === 2))[0].tasks).toEqual([tasks[2]]);
  expect(tasks).toHaveLength(3);
  expect(groupTasks([])).toEqual([]);
});

it("shows repeated descriptions once with unique stones and longest waiting time", () => {
  const tasks = [
    { label: "Receive", task_items: [{ line_id: "a" }], waiting_days: 1, assignee: "A" },
    {
      label: "Receive",
      task_items: [{ line_id: "b" }, { line_id: "a" }],
      waiting_days: 3,
      assignee: "B",
      overdue: true,
    },
    { label: "Check", task_items: [{ line_id: "a" }], waiting_days: 0 },
  ];
  const summaries = summarizeTasks(tasks);
  expect(summaries).toHaveLength(2);
  expect(summaries[0]).toMatchObject({
    label: "Receive",
    task_items: [{ line_id: "a" }, { line_id: "b" }],
    waiting_days: 3,
    overdue: true,
    assignees: ["A", "B"],
  });
  expect(tasks[0].task_items).toHaveLength(1);
});
