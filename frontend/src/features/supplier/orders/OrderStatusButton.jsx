import { useState } from "react";
import { updateSupplierOrderStatus } from "../../../services/supplierOrderService";
import {
  getTodayUtcDateString,
  hasRecordedShipment,
  validateShipmentForm,
} from "./shipmentValidation";

const nextStatus = { CONFIRMED: "PROCESSING", PROCESSING: "SHIPPED", SHIPPED: "DELIVERED" };

export default function OrderStatusButton({ order, onUpdated }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showShipmentForm, setShowShipmentForm] = useState(false);
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [estimatedDeliveryAt, setEstimatedDeliveryAt] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  const next = nextStatus[order.status];
  if (!next) return null;

  const isPaymentSucceeded = order.payment_status === "SUCCEEDED";
  const hasShipment = hasRecordedShipment(order);
  const deliveryBlockedByMissingShipment = next === "DELIVERED" && !hasShipment;

  const blockedMessage =
    order.payment_status === "CANCELLED"
      ? "Payment cancelled — fulfillment actions are disabled for this order."
      : order.payment_status === "PENDING"
      ? "Awaiting payment confirmation — fulfillment cannot advance until payment is SUCCEEDED."
      : "Payment is not confirmed as SUCCEEDED — fulfillment actions are disabled.";

  async function advance(shipmentPayload = null) {
    if (saving || !isPaymentSucceeded || deliveryBlockedByMissingShipment) return;
    setError("");
    setSaving(true);
    try {
      const updated = await updateSupplierOrderStatus(order.seller_order_id, next, shipmentPayload);
      setShowShipmentForm(false);
      setCarrier("");
      setTrackingNumber("");
      setEstimatedDeliveryAt("");
      setFieldErrors({});
      onUpdated(updated);
    } catch (err) {
      setError(err.message || "Unable to update order status.");
    } finally {
      setSaving(false);
    }
  }

  function handlePrimaryClick() {
    if (saving || !isPaymentSucceeded || deliveryBlockedByMissingShipment) return;
    setError("");
    if (next === "SHIPPED") {
      setShowShipmentForm(true);
      return;
    }
    advance();
  }

  async function handleShipmentSubmit(event) {
    event.preventDefault();
    if (saving || !isPaymentSucceeded) return;

    const validation = validateShipmentForm({
      carrier,
      trackingNumber,
      estimatedDeliveryAt,
    });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setError("Please correct the highlighted shipment fields.");
      return;
    }

    setFieldErrors({});
    await advance(validation.payload);
  }

  function cancelShipmentForm() {
    if (saving) return;
    setShowShipmentForm(false);
    setFieldErrors({});
    setError("");
  }

  const actionLabel =
    next === "PROCESSING"
      ? "Mark as PROCESSING"
      : next === "SHIPPED"
      ? "Ship Order & Add Tracking"
      : "Confirm Delivery (Mark as DELIVERED)";

  return (
    <div className="mt-5">
      {!showShipmentForm && (
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || !isPaymentSucceeded || deliveryBlockedByMissingShipment}
          onClick={handlePrimaryClick}
        >
          {saving ? "Updating..." : actionLabel}
        </button>
      )}

      {showShipmentForm && next === "SHIPPED" && (
        <form
          onSubmit={handleShipmentSubmit}
          noValidate
          className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4 space-y-4"
        >
          <div>
            <h4 className="text-sm font-semibold text-primary-800">
              Record Shipment Dispatch
            </h4>
            <p className="mt-0.5 text-xs text-neutral-600">
              Enter carrier and waybill details to dispatch this order and record shipment timestamp.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="shipment-carrier" className="label">
                Carrier / Delivery Provider <span className="text-critical">*</span>
              </label>
              <input
                id="shipment-carrier"
                type="text"
                className="input"
                maxLength={100}
                required
                disabled={saving}
                value={carrier}
                aria-invalid={Boolean(fieldErrors.carrier)}
                placeholder="e.g., DHL Express, FedEx Freight"
                onChange={(e) => {
                  setCarrier(e.target.value);
                  if (fieldErrors.carrier) setFieldErrors((prev) => ({ ...prev, carrier: "" }));
                }}
              />
              {fieldErrors.carrier && (
                <p role="alert" className="mt-1 text-xs text-critical">
                  {fieldErrors.carrier}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="shipment-tracking-number" className="label">
                Tracking / Waybill Number <span className="text-critical">*</span>
              </label>
              <input
                id="shipment-tracking-number"
                type="text"
                className="input mono"
                maxLength={150}
                required
                disabled={saving}
                value={trackingNumber}
                aria-invalid={Boolean(fieldErrors.tracking_number)}
                placeholder="e.g., AWB-88421901"
                onChange={(e) => {
                  setTrackingNumber(e.target.value);
                  if (fieldErrors.tracking_number) {
                    setFieldErrors((prev) => ({ ...prev, tracking_number: "" }));
                  }
                }}
              />
              {fieldErrors.tracking_number && (
                <p role="alert" className="mt-1 text-xs text-critical">
                  {fieldErrors.tracking_number}
                </p>
              )}
            </div>
          </div>

          <div className="sm:max-w-xs">
            <label htmlFor="shipment-estimated-delivery" className="label">
              Estimated Delivery Date <span className="text-xs font-normal text-neutral-500">(Optional)</span>
            </label>
            <input
              id="shipment-estimated-delivery"
              type="date"
              className="input"
              min={getTodayUtcDateString()}
              disabled={saving}
              value={estimatedDeliveryAt}
              aria-invalid={Boolean(fieldErrors.estimated_delivery_at)}
              onChange={(e) => {
                setEstimatedDeliveryAt(e.target.value);
                if (fieldErrors.estimated_delivery_at) {
                  setFieldErrors((prev) => ({ ...prev, estimated_delivery_at: "" }));
                }
              }}
            />
            {fieldErrors.estimated_delivery_at && (
              <p role="alert" className="mt-1 text-xs text-critical">
                {fieldErrors.estimated_delivery_at}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button type="submit" className="btn btn-primary" disabled={saving || !isPaymentSucceeded}>
              {saving ? "Submitting Shipment..." : "Confirm Shipment & Mark as SHIPPED"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={saving}
              onClick={cancelShipmentForm}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!isPaymentSucceeded && (
        <p role="note" className="mt-2 text-xs font-medium text-amber-900">
          {blockedMessage}
        </p>
      )}

      {isPaymentSucceeded && deliveryBlockedByMissingShipment && (
        <p role="note" className="mt-2 text-xs font-medium text-amber-900">
          Delivery confirmation is unavailable because no shipment record exists for this legacy order.
        </p>
      )}

      {error && <p role="alert" className="mt-2 text-sm text-critical">{error}</p>}
    </div>
  );
}
