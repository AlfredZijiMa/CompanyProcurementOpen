import { formatStoneQuantity } from "../workOrders/quantity";
import { formatDate } from "../../utils/dateFormat";
import type { Rfq } from "../../types";
import { BrandLogo } from "../../components/BrandLogo";

/** External document boundary: consume only the RFQ allowlisted DTO. */
export function RfqDocument({ data }: { data: Rfq }) {
  return (
    <article className="rfq-document" lang="en">
      <header>
        <BrandLogo englishOnly />
        <p className="rfq-kicker">SUPPLIER DOCUMENT</p>
        <h1>REQUEST FOR QUOTATION</h1>
        <p>
          RFQ Number: <strong>{data.rfq_number}</strong>
        </p>
        <p>Date: {formatDate(data.date)}</p>
      </header>
      <section className="rfq-meta">
        <div>
          <h2>Supplier</h2>
          <p>{data.supplier}</p>
          <p>Contact Person: {data.contact_person || "________________"}</p>
        </div>
        <div>
          <h2>Delivery Requirement</h2>
          <p>Required Delivery Date: {data.required_delivery_date || "To be confirmed"}</p>
        </div>
      </section>
      <table className="rfq-table">
        <thead>
          <tr>
            {["Stone / Material", "Description", "Specification", "Quantity", "Unit"].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.items.map((item, index) => (
            <tr key={index}>
              <td>{item.stone_material}</td>
              <td>{item.description}</td>
              <td>{item.specification || "—"}</td>
              <td>{formatStoneQuantity(item.quantity)}</td>
              <td>{item.unit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className="rfq-response-heading">Please provide your quotation</h2>
      <p>Please complete the pricing below and provide delivery and payment details.</p>
      <table className="rfq-table">
        <thead>
          <tr>
            {["Item", "Unit Price", "Total Price", "Currency", "Lead Time"].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.items.map((_, index) => (
            <tr className="response-row" key={index}>
              <td>{index + 1}</td>
              <td />
              <td />
              <td />
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <div className="response-field">
        Payment Terms: <span />
      </div>
      <div className="response-field">
        Remarks: <span />
      </div>
      <footer>
        Please reference the RFQ number when responding. This request is for quotation purposes only.
      </footer>
    </article>
  );
}
