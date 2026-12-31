import { summarizeParentOrderFulfillment } from "../orderStatusSummary";

function formatShortTimestamp(value) {
  if (!value) return null;
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function OrderTimeline({ status = "CONFIRMED", createdAt, sellerOrders = [] }) {
  const hasSellerOrders = Array.isArray(sellerOrders) && sellerOrders.length > 0;
  const summary = hasSellerOrders ? summarizeParentOrderFulfillment(sellerOrders) : null;
  const effectiveStatus = summary ? summary.primaryStatus : String(status || "CONFIRMED").toUpperCase();
  const singleOrder = hasSellerOrders && sellerOrders.length === 1 ? sellerOrders[0] : null;
  const isMultiSupplier = hasSellerOrders && sellerOrders.length > 1;

  const processingStartedCount = summary
    ? summary.counts.PROCESSING + summary.counts.SHIPPED + summary.counts.DELIVERED
    : 0;

  const steps = [
    {
      id: "CONFIRMED",
      label: "Order Confirmed",
      sublabel: "Recorded (not yet dispatched)",
      dateText: formatShortTimestamp(createdAt),
    },
    {
      id: "PROCESSING",
      label: "Supplier Processing",
      sublabel: isMultiSupplier
        ? `${processingStartedCount} of ${summary.total} suppliers preparing`
        : "Order preparation",
      dateText: singleOrder ? formatShortTimestamp(singleOrder.processing_at) : null,
    },
    {
      id: "SHIPPED",
      label: "Shipment Dispatched",
      sublabel: isMultiSupplier
        ? `${summary.dispatchedCount} of ${summary.total} shipments dispatched`
        : "Carrier & waybill recorded",
      dateText: singleOrder ? formatShortTimestamp(singleOrder.shipped_at) : null,
    },
    {
      id: "DELIVERED",
      label: "Delivered",
      sublabel: isMultiSupplier
        ? `${summary.deliveredCount} of ${summary.total} consignments delivered`
        : "Delivery confirmed",
      dateText: singleOrder ? formatShortTimestamp(singleOrder.delivered_at) : null,
    },
  ];

  const statusOrder = ["CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED"];
  const currentIdx = statusOrder.indexOf(effectiveStatus) !== -1 ? statusOrder.indexOf(effectiveStatus) : 0;

  return (
    <section className="bg-white border border-slate-200/90 rounded-2xl p-6 shadow-2xs mb-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
          Order Fulfillment Progress
        </h2>
        {summary?.isMixed && (
          <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
            Partial fulfillment across {summary.total} suppliers — see per-supplier shipments below.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 relative">
        {steps.map((step, idx) => {
          const isDone = idx <= currentIdx;
          const isCurrent = idx === currentIdx;

          return (
            <div key={step.id} className="relative flex flex-col items-start sm:items-center text-left sm:text-center">
              {/* Step indicator */}
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs transition-colors mb-2 z-10 ${
                  isDone
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "bg-slate-100 text-slate-400 border border-slate-200"
                } ${isCurrent ? "ring-4 ring-emerald-100" : ""}`}
              >
                {isDone ? (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                  </svg>
                ) : (
                  idx + 1
                )}
              </div>

              <p className={`text-xs font-bold ${isDone ? "text-slate-900" : "text-slate-400"}`}>
                {step.label}
              </p>

              <p className="text-[11px] text-slate-500 mt-0.5">
                {step.sublabel}
              </p>

              {step.dateText && (
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                  {step.dateText}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
