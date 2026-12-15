import { Button } from "../../components/ActionButton";
import { useCallback, useEffect } from "react";
import { Alert, Spin } from "antd";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { procurementApi } from "../../api/resources";
import { useLoad } from "../../hooks/useLoad";
import { RfqDocument } from "./RfqDocument";

export default function RfqPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const supplierId = Number(params.get("supplier_id"));
  const navigate = useNavigate();
  const loader = useCallback(() => procurementApi.rfq(id, supplierId), [id, supplierId]);
  const { data, loading, error } = useLoad(loader);
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = "en";
    return () => {
      document.documentElement.lang = previous;
    };
  }, []);
  if (error)
    return (
      <div className="document-shell">
        <Alert type="error" message={error} />
      </div>
    );
  if (loading || !data) return <Spin fullscreen />;
  return (
    <div className="document-shell">
      <div className="document-toolbar no-print">
        <Button onClick={() => navigate(`/procurement/${id}`)}>Back</Button>
        <Button type="primary" onClick={() => window.print()}>
          Print RFQ
        </Button>
      </div>
      <RfqDocument data={data} />
    </div>
  );
}
