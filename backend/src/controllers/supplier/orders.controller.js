const service = require("../../services/supplier/orders.service");

const ALLOWED_NEXT_STATUSES = ["PROCESSING", "SHIPPED", "DELIVERED"];
const ALLOWED_SHIPPED_KEYS = new Set([
  "status",
  "carrier",
  "tracking_number",
  "estimated_delivery_at",
]);
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

function validId(value) {
  return typeof value === "string" && /^[1-9]\d*$/.test(value) && BigInt(value) <= 9223372036854775807n;
}
function missing(res) {
  return res.status(404).json({ success: false, error: { code: "ORDER_NOT_FOUND", message: "Supplier order not found." } });
}
function badInput(res, message = "Invalid order ID or next status.") {
  return res.status(400).json({ success: false, error: { code: "INVALID_INPUT", message } });
}
function failed(res, error) {
  if (error?.statusCode && error?.code) {
    return res.status(error.statusCode).json({
      success: false,
      error: { code: error.code, message: error.message },
    });
  }
  console.error("Supplier order failed:", error);
  return res.status(500).json({ success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "Unable to process supplier order." } });
}

function parseEstimatedDeliveryAt(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return { ok: true, value: null };
  }
  if (typeof rawValue !== "string") {
    return { ok: false, message: "Estimated delivery date must be a valid ISO date string." };
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }

  const todayUtc = new Date().toISOString().slice(0, 10);
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    ) {
      return { ok: false, message: "Estimated delivery date is not a valid calendar date." };
    }
    if (trimmed < todayUtc) {
      return { ok: false, message: "Estimated delivery date cannot be in the past." };
    }
    return { ok: true, value: `${trimmed}T00:00:00.000Z` };
  }

  const isoDateTimeMatch = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(trimmed);
  if (!isoDateTimeMatch) {
    return { ok: false, message: "Estimated delivery date must use YYYY-MM-DD or ISO-8601 format." };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, message: "Estimated delivery date is invalid." };
  }
  if (parsed.toISOString().slice(0, 10) < todayUtc) {
    return { ok: false, message: "Estimated delivery date cannot be in the past." };
  }
  return { ok: true, value: parsed.toISOString() };
}

function parseShipmentInput(body) {
  const keys = Object.keys(body);
  if (keys.some((key) => !ALLOWED_SHIPPED_KEYS.has(key))) {
    return { ok: false, message: "Unsupported fields provided for shipment update." };
  }

  if (typeof body.carrier !== "string" || CONTROL_CHAR_REGEX.test(body.carrier)) {
    return { ok: false, message: "Carrier is required and must be a valid string." };
  }
  const carrier = body.carrier.trim();
  if (!carrier || carrier.length > 100) {
    return { ok: false, message: "Carrier must be between 1 and 100 characters." };
  }

  if (typeof body.tracking_number !== "string" || CONTROL_CHAR_REGEX.test(body.tracking_number)) {
    return { ok: false, message: "Tracking number is required and must be a valid string." };
  }
  const trackingNumber = body.tracking_number.trim();
  if (!trackingNumber || trackingNumber.length > 150) {
    return { ok: false, message: "Tracking number must be between 1 and 150 characters." };
  }

  const estimated = parseEstimatedDeliveryAt(body.estimated_delivery_at);
  if (!estimated.ok) {
    return estimated;
  }

  return {
    ok: true,
    value: {
      carrier,
      tracking_number: trackingNumber,
      estimated_delivery_at: estimated.value,
    },
  };
}

async function getAll(req, res) {
  try {
    const data = await service.getAll(req.supplierId);
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error) { return failed(res, error); }
}

async function getOne(req, res) {
  if (!validId(req.params.sellerOrderId)) {
    return res.status(400).json({ success: false, error: { code: "INVALID_INPUT", message: "Invalid order ID." } });
  }
  try {
    const data = await service.getOne(req.supplierId, req.params.sellerOrderId);
    return data ? res.status(200).json({ success: true, data }) : missing(res);
  } catch (error) { return failed(res, error); }
}

async function updateStatus(req, res) {
  const id = req.params.sellerOrderId;
  const body = req.body;
  if (!validId(id) || !body || typeof body !== "object" || Array.isArray(body)) {
    return badInput(res);
  }
  const next = body.status;
  if (!ALLOWED_NEXT_STATUSES.includes(next)) {
    return badInput(res);
  }

  let shipment = null;
  if (next === "SHIPPED") {
    const parsedShipment = parseShipmentInput(body);
    if (!parsedShipment.ok) {
      return badInput(res, parsedShipment.message);
    }
    shipment = parsedShipment.value;
  } else if (Object.keys(body).length !== 1) {
    return badInput(res, "Only status may be provided for this transition.");
  }

  try {
    const data = await service.updateStatus(req.supplierId, id, next, shipment);
    return res.status(200).json({ success: true, data });
  } catch (error) { return failed(res, error); }
}

module.exports = { getAll, getOne, updateStatus };
