const router = require("express").Router();
const controller = require("../../controllers/supplier/orders.controller");

/**
 * @api {get} /api/v1/supplier/orders List My Orders
 * @apiName ListSupplierOrders
 * @apiGroup Supplier Orders
 * @apiVersion 1.0.0
 * @apiDescription Returns seller_orders belonging to authenticated supplier. Each row includes its order_items; buyer_name comes from a stored company snapshot. Requires an authenticated user with SUPPLIER role and an APPROVED supplier account. Resource ownership is checked by the backend; supplier_id is never accepted from the client.
 * @apiPermission Supplier
 * @apiSuccess {Boolean} success true
 * @apiSuccess {Number} count Number of supplier orders.
 * @apiSuccess {Object[]} data Supplier order rows with items.
 * @apiSuccess {String} data.order_number Order number.
 * @apiSuccess {String} data.status CONFIRMED, PROCESSING, SHIPPED or DELIVERED.
 * @apiSuccess {String="SIMULATION","BANK_TRANSFER"} [data.payment_method] Order payment method.
 * @apiSuccess {String="PENDING","SUCCEEDED","CANCELLED"} [data.payment_status] Order payment status.
 * @apiSuccess {String} [data.paid_at] Payment timestamp when SUCCEEDED.
 * @apiSuccess {String} [data.processing_at] Timestamp when processing began.
 * @apiSuccess {String} [data.shipment_id] Recorded shipment identifier, if dispatched.
 * @apiSuccess {String} [data.carrier] Recorded carrier name.
 * @apiSuccess {String} [data.tracking_number] Recorded waybill or tracking number.
 * @apiSuccess {String} [data.shipped_at] Timestamp when shipment was dispatched.
 * @apiSuccess {String} [data.estimated_delivery_at] Optional estimated delivery date/timestamp.
 * @apiSuccess {String} [data.delivered_at] Timestamp when delivery was confirmed.
 * @apiSuccess {Object[]} data.items Purchased line item snapshots.
 * @apiError (401 Unauthorized) AUTH_REQUIRED Missing or expired session cookie.
 * @apiError (403 Forbidden) FORBIDDEN, SUPPLIER_NOT_APPROVED Authenticated user role is not SUPPLIER or supplier account is not APPROVED.
 * @apiError (500 Internal Server Error) INTERNAL_SERVER_ERROR Unexpected database/server error.
 * @apiSuccessExample {json} 200 OK:
 *     {
 *       "success": true,
 *       "count": 1,
 *       "data": [
 *         {
 *           "seller_order_id": "101",
 *           "order_id": "201",
 *           "supplier_id": "1",
 *           "order_number": "ORD-2026-0201",
 *           "purchase_reference": "PO-AIR-001",
 *           "buyer_name": "Demo Horizon Airlines",
 *           "status": "CONFIRMED",
 *           "created_at": "2026-10-20T09:30:00.000Z",
 *           "subtotal": "640.00",
 *           "shipping_fee": "35.00",
 *           "grand_total": "675.00",
 *           "currency": "USD",
 *           "payment_method": "BANK_TRANSFER",
 *           "payment_status": "PENDING",
 *           "paid_at": null,
 *           "items": [
 *             {
 *               "order_item_id": "301",
 *               "seller_order_id": "101",
 *               "listing_id": "1",
 *               "product_name_snapshot": "Engine Ignition Lead",
 *               "part_number_snapshot": "DEMO-PART-00001",
 *               "seller_sku_snapshot": "DEMO-S01-P0001",
 *               "condition_snapshot": "NEW",
 *               "quantity": 2,
 *               "unit_price": "320.00",
 *               "line_total": "640.00"
 *             }
 *           ]
 *         }
 *       ]
 *     }
 * @apiErrorExample {json} 401 Unauthorized:
 * {
 *   "success": false,
 *   "error": { "code": "AUTH_REQUIRED", "message": "Supplier login is required." }
 * }
 */
router.get("/", controller.getAll);

/**
 * @api {get} /api/v1/supplier/orders/:sellerOrderId Get Supplier Order
 * @apiName GetSupplierOrder
 * @apiGroup Supplier Orders
 * @apiVersion 1.0.0
 * @apiDescription Returns one owned supplier order with line item snapshots and monetary totals. Requires an authenticated user with SUPPLIER role and an APPROVED supplier account. Resource ownership is checked by the backend; supplier_id is never accepted from the client.
 * @apiPermission Supplier
 * @apiParam {String} sellerOrderId Positive BIGINT seller order identifier.
 * @apiSuccess {Boolean} success true
 * @apiSuccess {Object} data Supplier order with items.
 * @apiError (400 Bad Request) INVALID_INPUT Invalid order ID.
 * @apiError (401 Unauthorized) AUTH_REQUIRED Missing or expired session cookie.
 * @apiError (403 Forbidden) FORBIDDEN, SUPPLIER_NOT_APPROVED Authenticated user role is not SUPPLIER or supplier account is not APPROVED.
 * @apiError (404 Not Found) ORDER_NOT_FOUND Missing or not owned.
 * @apiError (500 Internal Server Error) INTERNAL_SERVER_ERROR Unexpected database/server error.
 * @apiSuccessExample {json} 200 OK:
 *     {
 *       "success": true,
 *       "data": {
 *         "seller_order_id": "101",
 *         "order_id": "201",
 *         "supplier_id": "1",
 *         "order_number": "ORD-2026-0201",
 *         "purchase_reference": "PO-AIR-001",
 *         "buyer_name": "Demo Horizon Airlines",
 *         "status": "CONFIRMED",
 *         "created_at": "2026-10-20T09:30:00.000Z",
 *         "subtotal": "640.00",
 *         "shipping_fee": "35.00",
 *         "grand_total": "675.00",
 *         "currency": "USD",
 *         "payment_method": "BANK_TRANSFER",
 *         "payment_status": "PENDING",
 *         "paid_at": null,
 *         "items": [
 *           {
 *             "order_item_id": "301",
 *             "seller_order_id": "101",
 *             "listing_id": "1",
 *             "product_name_snapshot": "Engine Ignition Lead",
 *             "part_number_snapshot": "DEMO-PART-00001",
 *             "seller_sku_snapshot": "DEMO-S01-P0001",
 *             "condition_snapshot": "NEW",
 *             "quantity": 2,
 *             "unit_price": "320.00",
 *             "line_total": "640.00"
 *           }
 *         ]
 *       }
 *     }
 * @apiErrorExample {json} 401 Unauthorized:
 * {
 *   "success": false,
 *   "error": { "code": "AUTH_REQUIRED", "message": "Supplier login is required." }
 * }
 */
router.get("/:sellerOrderId", controller.getOne);

/**
 * @api {patch} /api/v1/supplier/orders/:sellerOrderId/status Advance Order Status
 * @apiName UpdateSupplierOrderStatus
 * @apiGroup Supplier Orders
 * @apiVersion 1.0.0
 * @apiDescription Only one step forward: CONFIRMED to PROCESSING (records processing_at), PROCESSING to SHIPPED (creates shipment record with carrier, tracking_number, shipped_at and optional estimated_delivery_at in one transaction), SHIPPED to DELIVERED (requires existing shipment record and records delivered_at in one transaction). DELIVERED is terminal; row locking (FOR UPDATE OF so) prevents concurrent state races and duplicate shipments. Requires an authenticated user with SUPPLIER role, an APPROVED supplier account, and X-AeroRUL-Request: 1. Resource ownership is checked by the backend.
 * @apiPermission Supplier
 * @apiSampleRequest off
 * @apiParam {String} sellerOrderId Positive BIGINT seller order identifier.
 * @apiBody {String="PROCESSING","SHIPPED","DELIVERED"} status Next state in the permitted sequence.
 * @apiBody {String} [carrier] Required when status is SHIPPED (1–100 chars).
 * @apiBody {String} [tracking_number] Required when status is SHIPPED (1–150 chars).
 * @apiBody {String} [estimated_delivery_at] Optional when status is SHIPPED (YYYY-MM-DD or ISO-8601 date/timestamp, not in the past).
 * @apiSuccess {Boolean} success true
 * @apiSuccess {Object} data Updated supplier order with shipment details and items.
 * @apiError (400 Bad Request) INVALID_INPUT Invalid ID, body, next status, or shipment validation error.
 * @apiError (401 Unauthorized) AUTH_REQUIRED Missing or expired session cookie.
 * @apiError (403 Forbidden) FORBIDDEN, SUPPLIER_NOT_APPROVED, UNTRUSTED_REQUEST or UNTRUSTED_ORIGIN Supplier role, approved account, or trusted mutation header is required.
 * @apiError (404 Not Found) ORDER_NOT_FOUND Missing or not owned.
 * @apiError (409 Conflict) INVALID_TRANSITION Not the next permitted status.
 * @apiError (409 Conflict) PAYMENT_PENDING or PAYMENT_CANCELLED Order payment is not SUCCEEDED.
 * @apiError (409 Conflict) SHIPMENT_ALREADY_EXISTS Shipment already exists for this seller order.
 * @apiError (409 Conflict) DUPLICATE_TRACKING_NUMBER Duplicate carrier and tracking_number pair.
 * @apiError (409 Conflict) SHIPMENT_REQUIRED Legacy SHIPPED order has no recorded shipment for delivery confirmation.
 * @apiError (409 Conflict) ORDER_CHANGED Order or shipment changed concurrently.
 * @apiError (500 Internal Server Error) INTERNAL_SERVER_ERROR Unexpected database/server error.
 * @apiSuccessExample {json} 200 OK:
 *     {
 *       "success": true,
 *       "data": {
 *         "seller_order_id": "101",
 *         "order_id": "201",
 *         "supplier_id": "1",
 *         "order_number": "ORD-2026-0201",
 *         "purchase_reference": "PO-AIR-001",
 *         "buyer_name": "Demo Horizon Airlines",
 *         "status": "SHIPPED",
 *         "processing_at": "2026-10-20T09:35:00.000Z",
 *         "created_at": "2026-10-20T09:30:00.000Z",
 *         "subtotal": "640.00",
 *         "shipping_fee": "35.00",
 *         "grand_total": "675.00",
 *         "currency": "USD",
 *         "payment_method": "BANK_TRANSFER",
 *         "payment_status": "SUCCEEDED",
 *         "paid_at": "2026-10-20T09:32:00.000Z",
 *         "shipment_id": "55",
 *         "carrier": "DHL Express",
 *         "tracking_number": "AWB-88421901",
 *         "shipped_at": "2026-10-20T10:15:00.000Z",
 *         "estimated_delivery_at": "2026-10-24T00:00:00.000Z",
 *         "delivered_at": null,
 *         "items": [
 *           {
 *             "order_item_id": "301",
 *             "seller_order_id": "101",
 *             "listing_id": "1",
 *             "product_name_snapshot": "Engine Ignition Lead",
 *             "part_number_snapshot": "DEMO-PART-00001",
 *             "seller_sku_snapshot": "DEMO-S01-P0001",
 *             "condition_snapshot": "NEW",
 *             "quantity": 2,
 *             "unit_price": "320.00",
 *             "line_total": "640.00"
 *           }
 *         ]
 *       }
 *     }
 * @apiErrorExample {json} 401 Unauthorized:
 * {
 *   "success": false,
 *   "error": { "code": "AUTH_REQUIRED", "message": "Supplier login is required." }
 * }
 */
router.patch("/:sellerOrderId/status", controller.updateStatus);
module.exports = router;
