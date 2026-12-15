import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { localizeText } from "../../i18n/LocalizedText";
it("has English translations for every static Case 01 UI string", () => {
  const source = [
    "./DiamondCase.tsx",
    "./ReceiverAssignment.tsx",
    "./LfLots.tsx",
    "./LotAutoBalance.tsx",
    "./CombinedSettlement.tsx",
    "./SettlementPicker.tsx",
    "./PartialSettlementSources.tsx",
    "./SimpleQuotation.tsx",
  ]
    .map((file) => readFileSync(new URL(file, import.meta.url), "utf8"))
    .join("\n");
  const ast = ts.createSourceFile(
    "DiamondCase.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let count = 0;
  function visit(node: ts.Node) {
    if (ts.isStringLiteral(node) && /[\u3400-\u9fff]/.test(node.text)) {
      expect(localizeText(node.text, "en-SG"), node.text).not.toMatch(/[\u3400-\u9fff]/);
      count++;
    }
    if (ts.isJsxText(node)) expect(node.text).not.toMatch(/[\u3400-\u9fff]/);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  expect(count).toBeGreaterThan(70);
});
