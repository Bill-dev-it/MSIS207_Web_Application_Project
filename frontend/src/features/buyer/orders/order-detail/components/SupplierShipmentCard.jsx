import OrderStatusBadge from "../../components/OrderStatusBadge";
import { formatCurrency } from "../../../cart/utils/cartCalculations";
import { getShipmentViewModel } from "../orderStatusSummary";

function getPaymentLabel(paymentMethod, paymentStatus) {
  if (paymentMethod === "BANK_TRANSFER" && paymentStatus === "PENDING") {
    return {
      text: "Payment: Awaiting Confirmation",
      className: "bg-amber-50 text-amber-900 border-amber-300",
    };
  }
  if (paymentStatus === "SUCCEEDED") {
    return {
      text: paymentMethod === "SIMULATION" ? "Payment: Simulated (Succeeded)" : "Payment: Confirmed",
      className: "bg-emerald-50 text-emerald-800 border-emerald-200",
    };
  }
  if (paymentStatus === "CANCELLED") {
    return {
      text: "Payment: Cancelled",
      className: "bg-rose-50 text-rose-800 border-rose-200",
    };
  }
  if (paymentStatus) {
    return {
      text: `Payment: ${paymentStatus}`,
      className: "bg-slate-100 text-slate-700 border-slate-200",
    };
  }
  return null;
}

export default function SupplierShipmentCard({
  sellerOrder,
  paymentStatus = null,
  paymentMethod = null,
}) {
  const {
    supplier_name_snapshot,
    status,
    subtotal,
    carrier,
    tracking_number,
    shipped_at,
    estimated_delivery_at,
    delivered_at,
    items = [],
  } = sellerOrder;

  const shipmentView = getShipmentViewModel(sellerOrder);
  const paymentBadge = getPaymentLabel(paymentMethod, paymentStatus);

  return (
    <article className="bg-white border border-slate-200/90 rounded-2xl p-6 shadow-2xs space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center font-bold text-blue-700 text-xs">
            S
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {supplier_name_snapshot}
            </h3>
            <p className="text-[11px] text-slate-500">Supplier Consignment</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500">Fulfillment:</span>
            <OrderStatusBadge status={status} />
          </div>
          {paymentBadge && (
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${paymentBadge.className}`}
            >
              {paymentBadge.text}
            </span>
          )}
        </div>
      </div>

      {/* Shipment & Dispatch Status Section */}
      {shipmentView.hasShipment ? (
        <div className="p-4 bg-purple-50/60 border border-purple-200 rounded-xl space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-purple-800 font-bold">
              {shipmentView.isDelivered ? "Shipment Delivered" : "Shipment Dispatched"}
            </span>
            {tracking_number && (
              <span className="font-mono font-bold text-purple-900 bg-white px-2.5 py-0.5 rounded-md border border-purple-200">
                Waybill # {tracking_number}
              </span>
            )}
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-1 border-t border-purple-200/70">
            <div>
              <dt className="text-[11px] text-slate-500">Carrier</dt>
              <dd className="font-semibold text-slate-900 mt-0.5">
                {carrier || "Not provided"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500">Tracking Number</dt>
              <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                {tracking_number || "Not provided"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500">Shipment Date</dt>
              <dd className="font-medium text-slate-800 mt-0.5">
                {shipped_at ? new Date(shipped_at).toLocaleString() : "Not recorded"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500">Estimated Delivery</dt>
              <dd className="font-medium text-slate-800 mt-0.5">
                {estimated_delivery_at
                  ? new Date(estimated_delivery_at).toLocaleDateString()
                  : "Not specified"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500">Actual Delivery</dt>
              <dd className="font-medium text-slate-800 mt-0.5">
                {delivered_at
                  ? new Date(delivered_at).toLocaleString()
                  : shipmentView.isDelivered
                  ? "Not recorded"
                  : "In transit"}
              </dd>
            </div>
          </dl>
        </div>
      ) : shipmentView.isLegacyWithoutShipment ? (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600">
          Fulfillment status is <span className="font-semibold text-slate-800">{shipmentView.status}</span> (legacy order record — no carrier or tracking details were recorded).
        </div>
      ) : (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600">
          {shipmentView.status === "PROCESSING"
            ? "Supplier Processing — order is being prepared. Shipment dispatch details will appear once handed over to a carrier."
            : "Order Confirmed — recorded and awaiting supplier processing and shipment dispatch."}
        </div>
      )}

      {/* Items list */}
      <div className="divide-y divide-slate-100">
        {items.map((item) => (
          <div key={item.order_item_id} className="py-3 flex items-start gap-4">
            <div className="w-14 h-14 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center p-1 flex-shrink-0">
              <span aria-hidden="true" className="text-xs font-semibold text-slate-400">Part</span>
            </div>

            <div className="flex-1 min-w-0">
              <h4 className="text-xs font-bold text-slate-900 truncate">
                {item.product_name_snapshot}
              </h4>
              <p className="text-[11px] font-mono text-slate-600 mt-0.5">
                P/N {item.part_number_snapshot}{item.seller_sku_snapshot ? ` • SKU: ${item.seller_sku_snapshot}` : ""}
              </p>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.2 rounded">
                  {item.condition_snapshot}
                </span>
                <span>•</span>
                <span>Unit: {formatCurrency(item.unit_price)}</span>
              </div>
            </div>

            <div className="text-right flex-shrink-0">
              <p className="text-xs font-black font-mono text-slate-900">
                {formatCurrency(item.line_total)}
              </p>
              <p className="text-[11px] text-slate-500">
                Qty: {item.quantity}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Supplier Subtotal footer */}
      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
        <span>Consignment Subtotal ({items.length} {items.length === 1 ? "line item" : "line items"})</span>
        <span className="font-mono font-bold text-slate-900">
          {formatCurrency(subtotal)}
        </span>
      </div>
    </article>
  );
}
