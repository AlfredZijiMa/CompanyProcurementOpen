import phases from "../../../../backend/app/workflow_phases.json";

export function workflowPhaseGroups(nodes: string[]) {
  const groups: { title: string; indices: number[] }[] = [];
  nodes.forEach((node, index) => {
    const title = phases.find((phase) => phase.nodes.includes(node))?.label || node;
    const last = groups[groups.length - 1];
    if (last?.title === title) last.indices.push(index);
    else groups.push({ title, indices: [index] });
  });
  return groups;
}
