import { useParams } from "react-router-dom";
import RequestListPage from "../procurement/RequestListPage";
import PlaceholderPage from "../../pages/PlaceholderPage";
import { modules } from "./domain";

export default function WorkflowListPage() {
  const { module = "" } = useParams();
  if (!modules[module]) return <PlaceholderPage />;
  return <RequestListPage key={module} stageGroup={module} />;
}
