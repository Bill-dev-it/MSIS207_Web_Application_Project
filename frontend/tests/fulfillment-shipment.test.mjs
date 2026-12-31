import test from "node:test";
import assert from "node:assert/strict";
import {
  validateShipmentForm,
  hasRecordedShipment,
  isLegacyOrderWithoutShipment,
} from "../src/features/supplier/orders/shipmentValidation.js";
import {
  summarizeParentOrderFulfillment,
  getShipmentViewModel,
} from "../src/features/buyer/orders/order-detail/orderStatusSummary.js";

test("validateShipmentForm enforces carrier, tracking number, and optional future ETA", () => {
  const missing = validateShipmentForm({ carrier: " ", trackingNumber: "", estimatedDeliveryAt: "" }, "2026-12-31");
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.carrier);
  assert.ok(missing.errors.tracking_number);

  const pastEta = validateShipmentForm(
    { carrier: "DHL", trackingNumber: "AWB-123", estimatedDeliveryAt: "2026-12-30" },
    "2026-12-31"
  );
  assert.equal(pastEta.valid, false);
  assert.ok(pastEta.errors.estimated_delivery_at);

  const validNoEta = validateShipmentForm(
    { carrier: "  DHL Express ", trackingNumber: " AWB-123 ", estimatedDeliveryAt: "" },
    "2026-12-31"
  );
  assert.equal(validNoEta.valid, true);
  assert.deepEqual(validNoEta.payload, { carrier: "DHL Express", tracking_number: "AWB-123" });

  const validWithEta = validateShipmentForm(
    { carrier: "FedEx", trackingNumber: "FDX-999", estimatedDeliveryAt: "2027-01-03" },
    "2026-12-31"
  );
  assert.equal(validWithEta.valid, true);
  assert.deepEqual(validWithEta.payload, {
    carrier: "FedEx",
    tracking_number: "FDX-999",
    estimated_delivery_at: "2027-01-03",
  });
});

test("Legacy SHIPPED/DELIVERED detection identifies missing shipment rows without fabricating data", () => {
  const legacy = { status: "SHIPPED", shipment_id: null, carrier: null, tracking_number: null, shipped_at: null };
  assert.equal(hasRecordedShipment(legacy), false);
  assert.equal(isLegacyOrderWithoutShipment(legacy), true);
  assert.equal(getShipmentViewModel(legacy).isLegacyWithoutShipment, true);

  const tracked = { status: "SHIPPED", shipment_id: "5", carrier: "DHL", tracking_number: "AWB-1", shipped_at: "2026-12-31T08:00:00Z" };
  assert.equal(hasRecordedShipment(tracked), true);
  assert.equal(isLegacyOrderWithoutShipment(tracked), false);
  assert.equal(getShipmentViewModel(tracked).hasShipment, true);
});

test("summarizeParentOrderFulfillment never marks multi-supplier parent order shipped or delivered prematurely", () => {
  const mixed = summarizeParentOrderFulfillment([
    { status: "DELIVERED" },
    { status: "CONFIRMED" },
  ]);
  assert.equal(mixed.primaryStatus, "CONFIRMED");
  assert.equal(mixed.isMixed, true);
  assert.equal(mixed.dispatchedCount, 1);
  assert.equal(mixed.deliveredCount, 1);

  const partiallyDelivered = summarizeParentOrderFulfillment([
    { status: "DELIVERED" },
    { status: "SHIPPED" },
  ]);
  assert.equal(partiallyDelivered.primaryStatus, "SHIPPED");
  assert.equal(partiallyDelivered.isMixed, true);

  const allDelivered = summarizeParentOrderFulfillment([
    { status: "DELIVERED" },
    { status: "DELIVERED" },
  ]);
  assert.equal(allDelivered.primaryStatus, "DELIVERED");
  assert.equal(allDelivered.isMixed, false);
});
