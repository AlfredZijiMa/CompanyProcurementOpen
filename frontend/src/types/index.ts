export interface User {
  id: number;
  username: string;
  display_name: string;
  roles: string[];
  permissions: string[];
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
}
export interface Envelope<T> {
  data: T;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  per_page: number;
}
export type Category = "CRYSTAL" | "DIAMOND" | "GEMSTONE" | "OTHER";
export interface ProcurementItem {
  id?: number;
  category: Category;
  description: string;
  supplier_description: string;
  specification?: string;
  supplier_specification?: string;
  quantity: string | number;
  unit: string;
  supplier_unit: string;
  source_line?: string;
  shape?: string;
  size?: string;
  grade?: string;
  source_notes?: string;
  factory_price?: string | number | null;
  factory_currency?: string | null;
  auxiliary_quantity?: string | number | null;
  auxiliary_unit?: string | null;
  demand_references?: { customer?: string; order_reference?: string; style_reference?: string }[];
}
export interface ProcurementInput {
  workflow_mode?: "LEGACY" | "PHASE1";
  title: string;
  production_order_reference?: string;
  remarks?: string;
  source_form_reference?: string;
  applicant_contact?: string;
  required_delivery_date?: string;
  items: ProcurementItem[];
}
export interface ProcurementRequest extends ProcurementInput {
  id: number;
  number: string;
  status: string;
  created_at: string;
  workflow_stages: string[];
  version: number;
  editable: { header: boolean; items: boolean; reason: string };
}
export interface Supplier {
  id: number;
  name: string;
  english_name: string;
  contact_person?: string;
  english_contact_person?: string;
  email?: string;
  phone?: string;
  remarks?: string;
  is_active: boolean;
}
export type SupplierInput = Omit<Supplier, "id">;
export interface Rfq {
  rfq_number: string;
  date: string;
  supplier: string;
  contact_person: string;
  required_delivery_date: string;
  items: {
    stone_material: string;
    description: string;
    specification: string;
    quantity: string;
    unit: string;
  }[];
}
