import { api } from "./client";
import type { WorkflowSnapshot } from "../features/workflow/types";
import type {
  Envelope,
  Page,
  ProcurementInput,
  ProcurementRequest,
  Supplier,
  SupplierInput,
  Rfq,
} from "../types";

export const procurementApi = {
  list: async (page = 1, search = "", stageGroup?: string) =>
    (
      await api.get<Envelope<Page<ProcurementRequest>>>("/procurement-requests", {
        params: { page, search, stage_group: stageGroup },
      })
    ).data.data,
  get: async (id: string) =>
    (await api.get<Envelope<ProcurementRequest>>(`/procurement-requests/${id}`)).data.data,
  create: async (input: ProcurementInput) =>
    (await api.post<Envelope<ProcurementRequest>>("/procurement-requests", input)).data.data,
  update: async (
    id: string,
    input: Omit<ProcurementInput, "items"> & {
      items?: ProcurementInput["items"];
      version: number;
      change_reason: string;
    },
  ) => (await api.put<Envelope<ProcurementRequest>>(`/procurement-requests/${id}`, input)).data.data,
  cancel: async (id: string, version: number, reason: string) =>
    (
      await api.post<Envelope<ProcurementRequest>>(`/procurement-requests/${id}/cancel`, {
        version,
        reason,
      })
    ).data.data,
  rfq: async (id: string, supplierId: number) =>
    (
      await api.get<Envelope<Rfq>>(`/procurement-requests/${id}/rfq`, {
        params: { supplier_id: supplierId },
      })
    ).data.data,
};
export const workflowApi = {
  get: async (id: string) =>
    (await api.get<Envelope<WorkflowSnapshot>>(`/procurement-requests/${id}/workflow`)).data.data,
  action: async (id: string, itemId: number, input: Record<string, unknown>) =>
    (
      await api.post<Envelope<WorkflowSnapshot>>(
        `/procurement-requests/${id}/items/${itemId}/actions`,
        input,
      )
    ).data.data,
  removeAttachment: async (id: string, attachmentId: number, version: number) =>
    (
      await api.delete<Envelope<WorkflowSnapshot>>(
        `/procurement-requests/${id}/attachments/${attachmentId}`,
        { data: { version } },
      )
    ).data.data,
  upload: async (id: string, file: File, purpose: string) => {
    const body = new FormData();
    body.append("file", file);
    body.append("purpose", purpose);
    return (await api.post<Envelope<{ id: number }>>(`/procurement-requests/${id}/attachments`, body))
      .data.data;
  },
};
export const suppliersApi = {
  list: async (page = 1, perPage = 20) =>
    (
      await api.get<Envelope<Page<Supplier>>>("/suppliers", {
        params: { page, per_page: perPage },
      })
    ).data.data,
  create: async (input: SupplierInput) =>
    (await api.post<Envelope<Supplier>>("/suppliers", input)).data.data,
  update: async (id: number, input: SupplierInput) =>
    (await api.put<Envelope<Supplier>>(`/suppliers/${id}`, input)).data.data,
  remove: async (id: number) => {
    await api.delete(`/suppliers/${id}`);
  },
};
