import { it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WorkflowProgressDetails from "./WorkflowProgressDetails";

it("highlights the one-based current step and expands the full flow", () => {
  const html = renderToStaticMarkup(
    <WorkflowProgressDetails
      fallback="Unknown"
      detail="Fallback"
      progress={{
        nodes: Array.from({ length: 19 }, (_, i) => "Step " + (i + 1)),
        current: 3,
        percent: 25,
        detail: "Progress detail",
      }}
    />,
  );
  expect(html.replace(/<[^>]*>/g, "")).toContain("4/19");
  expect(html).toContain("Step 4");
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain("workflow-current-highlight");
  expect(html.replace(/<[^>]*>/g, "")).toContain("1.");
  expect(html.replace(/<[^>]*>/g, "")).toContain("19.");
});
