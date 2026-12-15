export interface Attachment {
  id: number;
  original_name: string;
  purpose: string;
  created_at: string;
  uploaded_by_id: number;
  in_use: boolean;
}
export interface Quote {
  id: number;
  supplier_id: number;
  supplier: string;
  currency: string;
  unit_price: string;
  notes: string;
  quotation_date: string;
  evidence_attachment_id: number;
}
export interface WorkflowItem {
  arrivals?: {
    id: number;
    arrival_date: string;
    quantity: string;
    identifications: { value: string }[];
    selections: { quantity_used: string }[];
    returns: { quantity: string }[];
  }[];
  candidate_usage?: string;
  settlement?: { quantity: string; confirmed_at: string; notification: string } | null;
  adjustments?: { id: number; quantity_delta: string; reason: string }[];
  invoices?: {
    id: number;
    number: string;
    amount: string;
    currency: string;
    review: { quantity: string; verified_at: string | null; verified_by_id: number | null };
    files: { attachment_id: number }[];
  }[];
  hk_confirmation?: {
    actor_id: number;
    confirmed_at: string;
    seen_version: number;
    result: string;
    remarks: string;
  } | null;
  item_id: number;
  description: string;
  category: string;
  quantity: string;
  unit: string;
  flow: {
    stage: string;
    version: number;
    route?: string;
    selling_price?: string;
    selling_currency?: string;
    sales_contact?: string;
    quotation_id?: number;
  };
  checks: {
    id: number;
    location_id: number;
    location: string;
    checker: string;
    stock_exists: boolean;
    alternative_usable: boolean;
    remarks: string;
    checked_at: string;
  }[];
  quotations: Quote[];
  required_signature_sites: string[];
  required_inventory_sites?: string[];
  signatures: {
    id: number;
    site: string;
    signer: string;
    signed_at: string;
    evidence_attachment_id: number;
    remarks: string;
  }[];
  factory_cart: {
    reference: string;
    status: string;
    fulfilled_quantity?: string;
    quantity_used?: string;
    selected_at?: string;
    selection_remarks?: string;
    selection_evidence_attachment_id?: number;
  } | null;
  finance_package: { hk_prepared_by: string; prepared_at: string } | null;
  timing_guidance: { selection_days: number[]; supplier_days: number[] | null; basis: string };
  approvals: {
    id: number;
    stage: string;
    approver: string;
    status: string;
    comment: string;
    approved_at: string;
    evidence_attachment_id: number;
    document_version?: number | null;
    snapshot_hash?: string | null;
  }[];
  purchase: { number: string; currency: string; status: string } | null;
  arrival: {
    arrival_date: string;
    quantity: string;
    delivery_mode: string;
    transport_reference: string;
  } | null;
  identifications: { value: string }[];
  selections: { quantity_used: string; selected_at: string }[];
  returns: { quantity: string; return_date: string; remarks: string }[];
  invoice: {
    number: string;
    amount: string;
    currency: string;
    archive_status: string;
    invoice_date: string;
    archived_at: string;
  } | null;
}
export interface WorkflowSnapshot {
  workflow_mode?: "LEGACY" | "PHASE1";
  request_version: number;
  request_status: string;
  items: WorkflowItem[];
  locations: { id: number; name: string; code: string }[];
  attachments: Attachment[];
  open_rules: string[];
  history: {
    id: number;
    action: string;
    actor: string;
    timestamp: string;
    new_value: Record<string, unknown>;
    previous_value?: { quotation?: Quote; production_order_reference?: string };
  }[];
}
