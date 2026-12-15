export function workOrderReturnTarget(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\/(?:work-orders|po-associations|work-monitor|approvals|workspaces\/[\w-]+)?(?:\?[^#]*)?$/.test(
      value,
    )
  )
    return "/work-orders";
  return value;
}
