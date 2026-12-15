import { supplierDisplay } from "./supplierDisplay";
import { translateUiText } from "../../i18n/LocalizedText";
import { formatStoneQuantity } from "./quantity";
import { LocalizedText } from "../../i18n/LocalizedText";
import { BrandLogo } from "../../components/BrandLogo";
import { label, display } from "./domain";
import type { Order, Dict } from "./domain";
export default function PrintSummary({ order }: { order: Order }) {
  return (
    <section className="v1-print-summary">
      <BrandLogo />
      <h1>
        <LocalizedText text={"FACET 生产需求／订购与核销摘要"} />
      </h1>
      <p>
        {order.number} · {order.title}
        <LocalizedText text={" · 生产单："} />
        {order.source_reference || translateUiText("見原件")}
        <LocalizedText text={" · 版次："} />
        {order.version} · {label(order.status)}
      </p>
      <h2>
        <LocalizedText text={"原始需求与供料"} />
      </h2>
      <table>
        <thead>
          <tr>
            <th>
              <LocalizedText text={"石料／规格"} />
            </th>
            <th>
              <LocalizedText text={"需求量"} />
            </th>
            <th>
              <LocalizedText text={"已供料"} />
            </th>
            <th>
              <LocalizedText text={"未分配缺口"} />
            </th>
            <th>
              <LocalizedText text={"指定买手"} />
            </th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.id}>
              <td>
                {l.description}／{l.stone_type}
              </td>
              <td>
                {formatStoneQuantity(l.quantity)} {l.unit}
              </td>
              <td>{formatStoneQuantity(l.supplied)}</td>
              <td>{formatStoneQuantity(l.gap)}</td>
              <td>{order.people[String(l.buyer_id)] || translateUiText("未指派")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {order.packets.map((p) => (
        <section key={p.id}>
          <h2>
            <LocalizedText text={"正式订购单 "} />
            {p.id.slice(0, 8)}
            <LocalizedText text={" · 版"} />
            {p.revision} · {label(p.status)}
          </h2>
          <p>
            <LocalizedText text={"买手："} />
            {order.people[String(p.buyer_id)]}
            <LocalizedText text={" · 快照："} />
            {p.snapshot_hash || translateUiText("尚未批准")}
          </p>
          <table>
            <thead>
              <tr>
                <th>
                  <LocalizedText text={"石料"} />
                </th>
                <th>
                  <LocalizedText text={"订购量"} />
                </th>
                <th>
                  <LocalizedText text={"买价"} />
                </th>
                <th>
                  <LocalizedText text={"卖价及来源"} />
                </th>
                <th>
                  <LocalizedText text={"厂价／系数版本"} />
                </th>
              </tr>
            </thead>
            <tbody>
              {Object.entries((p.data.choices || {}) as Record<string, Dict>).map(([lid, c]) => {
                const q = order.resources.find((r) => r.id === c.quote_id);
                return (
                  <tr key={lid}>
                    <td>{order.lines.find((l) => l.id === lid)?.description}</td>
                    <td>{String((p.data.quantities as Dict)?.[lid] || "")}</td>
                    <td>
                      {display(q?.data.currency)} {display(q?.data.price)}
                    </td>
                    <td>
                      {display(c.selling_currency)} {display(c.selling_price)}／
                      {display(c.sales_provider)}
                    </td>
                    <td>
                      {display(c.factory_price)}
                      <LocalizedText text={"＝买价÷"} />
                      {display(c.coefficient)}
                      <LocalizedText text={"（版"} />
                      {display(c.coefficient_version)}）
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}
      <h2>
        <LocalizedText text={"实收、入仓、有效退货、发票与香港核对"} />
      </h2>
      <table>
        <thead>
          <tr>
            <th>
              <LocalizedText text={"记录"} />
            </th>
            <th>
              <LocalizedText text={"单号／对象"} />
            </th>
            <th>
              <LocalizedText text={"数量"} />
            </th>
            <th>
              <LocalizedText text={"状态"} />
            </th>
            <th>
              <LocalizedText text={"日期／到期日"} />
            </th>
          </tr>
        </thead>
        <tbody>
          {order.resources
            .filter((r) =>
              ["RECEIPT", "WAREHOUSE", "RETURN", "INVOICE", "HK_REVIEW"].includes(r.kind || ""),
            )
            .map((r) => (
              <tr key={r.id}>
                <td>
                  {label(r.kind)} · {r.id.slice(0, 8)}
                </td>
                <td>
                  {display(supplierDisplay(r.data.number || r.data.receipt_id || r.data.supplier_name))}
                </td>
                <td>
                  {r.quantity || display(r.data.amount)} {r.unit || display(r.data.currency)}
                </td>
                <td>{label(r.status)}</td>
                <td>
                  {display(r.data.received_date || r.data.invoice_date)}／{display(r.data.due_date)}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      <p>
        <LocalizedText
          text={"本摘要与关联原件共同留存；未标示财务已收件、入帐或付款。打印不是新的业务批准。"}
        />
      </p>
    </section>
  );
}
