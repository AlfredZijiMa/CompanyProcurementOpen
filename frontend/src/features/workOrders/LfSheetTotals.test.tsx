import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Table } from "antd";
import LfSheetTotals, { sumSheetQuantity } from "./LfSheetTotals";
it("sums saved Case 01 quantities and updates with edited rows", () => {
  const sheets = [
    ["101.22", "2.01", "99.21"],
    ["73.70", "2.24", "71.46"],
    ["118.89", "23.52", "95.37"],
  ].map(([received, returned, retained], id) => ({ id, data: { received, returned, retained } }));
  const html = renderToStaticMarkup(
    <Table
      rowKey="id"
      dataSource={sheets}
      columns={[{ dataIndex: "id" }]}
      summary={(rows) => <LfSheetTotals sheets={rows} />}
    />,
  );
  for (const value of ["合计", "293.81", "27.77", "266.04"]) expect(html).toContain(value);
  expect(sumSheetQuantity(["101.22", "73.70", "118.90"])).toBe("293.82");
  expect(sumSheetQuantity(["0.1", "0.2"])).toBe("0.30");
  expect(sumSheetQuantity(["0.0001", "0.0002"])).toBe("0.0003");
  expect(sumSheetQuantity(["0.000", "10.000"])).toBe("10.00");
  expect(sumSheetQuantity([undefined])).toBe("—");
});
