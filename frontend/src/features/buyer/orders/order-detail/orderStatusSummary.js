const STAGE_ORDER = ["CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED"];

export function summarizeParentOrderFulfillment(sellerOrders = []) {
  const list = Array.isArray(sellerOrders) ? sellerOrders : [];
  const counts = {
    CONFIRMED: 0,
    PROCESSING: 0,
    SHIPPED: 0,
    DELIVERED: 0,
  };

  for (const sellerOrder of list) {
    const normalized = String(sellerOrder?.status || "CONFIRMED").toUpperCase();
    if (Object.prototype.hasOwnProperty.call(counts, normalized)) {
      counts[normalized] += 1;
    } else {
      counts.CONFIRMED += 1;
    }
  }

  const statuses = list.map((item) => String(item?.status || "CONFIRMED").toUpperCase());
  const primaryStatus =
    STAGE_ORDER.find((stage) => statuses.includes(stage)) || "CONFIRMED";
  const dispatchedCount = counts.SHIPPED + counts.DELIVERED;
  const deliveredCount = counts.DELIVERED;
  const total = list.length;
  const isMixed = new Set(statuses).size > 1;

  let summaryLabel = "";
  if (total > 1 && isMixed) {
    summaryLabel = `${dispatchedCount} of ${total} consignments dispatched • ${deliveredCount} of ${total} delivered`;
  }

  return {
    total,
    counts,
    primaryStatus,
    dispatchedCount,
    deliveredCount,
    isMixed,
    summaryLabel,
  };
}

export function getShipmentViewModel(sellerOrder) {
  const status = String(sellerOrder?.status || "CONFIRMED").toUpperCase();
  const hasShipment = Boolean(
    sellerOrder &&
      (sellerOrder.shipment_id ||
        sellerOrder.carrier ||
        sellerOrder.tracking_number ||
        sellerOrder.shipped_at)
  );
  const isLegacyWithoutShipment = Boolean(
    sellerOrder &&
      (status === "SHIPPED" || status === "DELIVERED") &&
      !hasShipment
  );

  return {
    status,
    hasShipment,
    isLegacyWithoutShipment,
    isDispatched: status === "SHIPPED" || status === "DELIVERED",
    isDelivered: status === "DELIVERED",
  };
}
