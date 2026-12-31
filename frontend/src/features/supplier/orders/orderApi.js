import { supplierRequest } from "../api";

export async function fetchOrders() {
  return (await supplierRequest("/orders")).data;
}
export async function fetchOrder(id) {
  return (await supplierRequest(`/orders/${encodeURIComponent(id)}`)).data;
}
export async function advanceOrderStatus(id, status, shipment = null) {
  const body =
    status === "SHIPPED" && shipment
      ? {
          status,
          carrier: shipment.carrier,
          tracking_number: shipment.tracking_number,
          ...(shipment.estimated_delivery_at
            ? { estimated_delivery_at: shipment.estimated_delivery_at }
            : {}),
        }
      : { status };

  return (await supplierRequest(`/orders/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body,
  })).data;
}
