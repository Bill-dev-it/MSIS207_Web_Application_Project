const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export function getTodayUtcDateString(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function hasRecordedShipment(order) {
  return Boolean(order && (order.shipment_id || order.shipped_at));
}

export function isLegacyOrderWithoutShipment(order) {
  return Boolean(
    order &&
      (order.status === "SHIPPED" || order.status === "DELIVERED") &&
      !order.shipment_id &&
      !order.carrier &&
      !order.tracking_number &&
      !order.shipped_at
  );
}

export function validateShipmentForm(
  { carrier = "", trackingNumber = "", estimatedDeliveryAt = "" } = {},
  todayDate = getTodayUtcDateString()
) {
  const errors = {};

  if (typeof carrier !== "string" || CONTROL_CHAR_REGEX.test(carrier)) {
    errors.carrier = "Carrier name contains invalid characters.";
  } else {
    const trimmedCarrier = carrier.trim();
    if (!trimmedCarrier) {
      errors.carrier = "Carrier or delivery provider is required.";
    } else if (trimmedCarrier.length > 100) {
      errors.carrier = "Carrier name must be 100 characters or fewer.";
    }
  }

  if (typeof trackingNumber !== "string" || CONTROL_CHAR_REGEX.test(trackingNumber)) {
    errors.tracking_number = "Tracking number contains invalid characters.";
  } else {
    const trimmedTracking = trackingNumber.trim();
    if (!trimmedTracking) {
      errors.tracking_number = "Tracking or waybill number is required.";
    } else if (trimmedTracking.length > 150) {
      errors.tracking_number = "Tracking number must be 150 characters or fewer.";
    }
  }

  const trimmedEta = typeof estimatedDeliveryAt === "string" ? estimatedDeliveryAt.trim() : "";
  if (estimatedDeliveryAt !== undefined && estimatedDeliveryAt !== null && typeof estimatedDeliveryAt !== "string") {
    errors.estimated_delivery_at = "Estimated delivery date must be a valid date.";
  } else if (trimmedEta) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedEta);
    if (!match) {
      errors.estimated_delivery_at = "Use YYYY-MM-DD format for estimated delivery date.";
    } else {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (
        dt.getUTCFullYear() !== year ||
        dt.getUTCMonth() + 1 !== month ||
        dt.getUTCDate() !== day
      ) {
        errors.estimated_delivery_at = "Estimated delivery date is not a valid calendar date.";
      } else if (trimmedEta < todayDate) {
        errors.estimated_delivery_at = "Estimated delivery date cannot be in the past.";
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, payload: null };
  }

  return {
    valid: true,
    errors: {},
    payload: {
      carrier: carrier.trim(),
      tracking_number: trackingNumber.trim(),
      ...(trimmedEta ? { estimated_delivery_at: trimmedEta } : {}),
    },
  };
}
