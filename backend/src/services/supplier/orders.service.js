"use strict";

const pool = require("../../config/db");

const NEXT_BY_STATUS = {
  CONFIRMED: "PROCESSING",
  PROCESSING: "SHIPPED",
  SHIPPED: "DELIVERED",
};

const ORDER_COLUMNS = `
  so.seller_order_id, so.order_id, so.supplier_id,
  o.order_number, o.purchase_reference,
  o.company_name_snapshot AS buyer_name,
  so.status, so.processing_at, so.created_at, so.subtotal, so.shipping_fee,
  so.grand_total, o.currency,
  p.payment_method, p.status AS payment_status, p.paid_at,
  sh.shipment_id, sh.carrier, sh.tracking_number,
  sh.shipped_at, sh.estimated_delivery_at, sh.delivered_at
`;

function failure(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

// A supplier may retrieve only orders assigned to their account.
async function getAll(supplierId) {
  const ordersResult = await pool.query(`
    SELECT ${ORDER_COLUMNS}
    FROM seller_orders so
    JOIN orders o ON o.order_id = so.order_id
    LEFT JOIN payments p ON p.order_id = o.order_id
    LEFT JOIN shipments sh ON sh.seller_order_id = so.seller_order_id
    WHERE so.supplier_id = $1
    ORDER BY so.created_at DESC, so.seller_order_id DESC
  `, [supplierId]);
  if (!ordersResult.rowCount) return [];

  const itemsResult = await pool.query(`
    SELECT oi.order_item_id, oi.seller_order_id, oi.listing_id,
           oi.product_name_snapshot, oi.part_number_snapshot,
           oi.seller_sku_snapshot, oi.condition_snapshot,
           oi.quantity, oi.unit_price, oi.line_total
    FROM order_items oi
    JOIN seller_orders so ON so.seller_order_id = oi.seller_order_id
    WHERE so.supplier_id = $1
    ORDER BY oi.order_item_id
  `, [supplierId]);

  // Attach each order's purchased items without changing their stored order.
  return ordersResult.rows.map((order) => ({
    ...order,
    items: itemsResult.rows.filter(
      (item) => String(item.seller_order_id) === String(order.seller_order_id)
    ),
  }));
}

// Returns null when the order does not exist or belongs to another supplier.
async function getOne(supplierId, sellerOrderId, db = pool) {
  const ordersResult = await db.query(`
    SELECT ${ORDER_COLUMNS}
    FROM seller_orders so
    JOIN orders o ON o.order_id = so.order_id
    LEFT JOIN payments p ON p.order_id = o.order_id
    LEFT JOIN shipments sh ON sh.seller_order_id = so.seller_order_id
    WHERE so.supplier_id = $1 AND so.seller_order_id = $2
  `, [supplierId, sellerOrderId]);
  if (!ordersResult.rowCount) return null;

  const itemsResult = await db.query(`
    SELECT oi.order_item_id, oi.seller_order_id, oi.listing_id,
           oi.product_name_snapshot, oi.part_number_snapshot,
           oi.seller_sku_snapshot, oi.condition_snapshot,
           oi.quantity, oi.unit_price, oi.line_total
    FROM order_items oi
    WHERE oi.seller_order_id = $1
    ORDER BY oi.order_item_id
  `, [sellerOrderId]);

  return { ...ordersResult.rows[0], items: itemsResult.rows };
}

async function transitionToProcessing(client, supplierId, sellerOrderId) {
  const result = await client.query(`
    UPDATE public.seller_orders
    SET status = 'PROCESSING',
        processing_at = COALESCE(processing_at, CURRENT_TIMESTAMP)
    WHERE seller_order_id = $1
      AND supplier_id = $2
      AND status = 'CONFIRMED'
    RETURNING seller_order_id
  `, [sellerOrderId, supplierId]);
  if (result.rowCount !== 1) {
    throw failure(409, "ORDER_CHANGED", "Order status changed. Reload and try again.");
  }
}

async function transitionToShipped(client, supplierId, sellerOrderId, current, shipment) {
  if (current.shipment_id) {
    throw failure(409, "SHIPMENT_ALREADY_EXISTS", "A shipment record already exists for this order.");
  }
  if (!shipment?.carrier || !shipment?.tracking_number) {
    throw failure(400, "INVALID_INPUT", "Carrier and tracking number are required when shipping an order.");
  }

  try {
    await client.query(`
      INSERT INTO public.shipments
        (seller_order_id, carrier, tracking_number, shipped_at, estimated_delivery_at)
      VALUES ($1, $2, $3, CURRENT_TIMESTAMP, $4)
      RETURNING shipment_id
    `, [sellerOrderId, shipment.carrier, shipment.tracking_number, shipment.estimated_delivery_at ?? null]);
  } catch (error) {
    if (error && error.code === "23505") {
      if (error.constraint === "uq_shipments_carrier_tracking") {
        throw failure(409, "DUPLICATE_TRACKING_NUMBER", "A shipment with this carrier and tracking number already exists.");
      }
      throw failure(409, "SHIPMENT_ALREADY_EXISTS", "A shipment record already exists for this order.");
    }
    throw error;
  }

  const orderResult = await client.query(`
    UPDATE public.seller_orders
    SET status = 'SHIPPED'
    WHERE seller_order_id = $1
      AND supplier_id = $2
      AND status = 'PROCESSING'
    RETURNING seller_order_id
  `, [sellerOrderId, supplierId]);
  if (orderResult.rowCount !== 1) {
    throw failure(409, "ORDER_CHANGED", "Order status changed. Reload and try again.");
  }
}

async function transitionToDelivered(client, supplierId, sellerOrderId, current) {
  if (!current.shipment_id) {
    throw failure(
      409,
      "SHIPMENT_REQUIRED",
      "Cannot confirm delivery because no shipment record exists for this order."
    );
  }
  if (current.delivered_at) {
    throw failure(409, "ORDER_CHANGED", "Delivery timestamp has already been recorded for this shipment.");
  }

  const shipmentResult = await client.query(`
    UPDATE public.shipments
    SET delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP)
    WHERE shipment_id = $1
      AND seller_order_id = $2
      AND delivered_at IS NULL
    RETURNING shipment_id
  `, [current.shipment_id, sellerOrderId]);
  if (shipmentResult.rowCount !== 1) {
    throw failure(409, "ORDER_CHANGED", "Shipment state changed. Reload and try again.");
  }

  const orderResult = await client.query(`
    UPDATE public.seller_orders
    SET status = 'DELIVERED'
    WHERE seller_order_id = $1
      AND supplier_id = $2
      AND status = 'SHIPPED'
    RETURNING seller_order_id
  `, [sellerOrderId, supplierId]);
  if (orderResult.rowCount !== 1) {
    throw failure(409, "ORDER_CHANGED", "Order status changed. Reload and try again.");
  }
}

// Atomically advances a supplier order one step forward and manages shipment records when shipping/delivering.
async function updateStatus(supplierId, sellerOrderId, next, shipment = null) {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;

    const lockedResult = await client.query(`
      SELECT so.seller_order_id, so.order_id, so.supplier_id, so.status, so.processing_at,
             p.status AS payment_status,
             sh.shipment_id, sh.carrier, sh.tracking_number,
             sh.shipped_at, sh.estimated_delivery_at, sh.delivered_at
      FROM public.seller_orders so
      LEFT JOIN public.payments p ON p.order_id = so.order_id
      LEFT JOIN public.shipments sh ON sh.seller_order_id = so.seller_order_id
      WHERE so.supplier_id = $1
        AND so.seller_order_id = $2
      FOR UPDATE OF so
    `, [supplierId, sellerOrderId]);

    if (!lockedResult.rowCount) {
      throw failure(404, "ORDER_NOT_FOUND", "Supplier order not found.");
    }

    const current = lockedResult.rows[0];
    if (current.payment_status !== "SUCCEEDED") {
      const cancelled = current.payment_status === "CANCELLED";
      throw failure(
        409,
        cancelled ? "PAYMENT_CANCELLED" : "PAYMENT_PENDING",
        cancelled
          ? "Cannot advance fulfillment because the order payment was cancelled."
          : "Cannot advance fulfillment until the order payment is confirmed as SUCCEEDED."
      );
    }

    if (NEXT_BY_STATUS[current.status] !== next) {
      throw failure(409, "INVALID_TRANSITION", "Order status must advance one step.");
    }

    if (next === "PROCESSING") {
      await transitionToProcessing(client, supplierId, sellerOrderId);
    } else if (next === "SHIPPED") {
      await transitionToShipped(client, supplierId, sellerOrderId, current, shipment);
    } else if (next === "DELIVERED") {
      await transitionToDelivered(client, supplierId, sellerOrderId, current);
    } else {
      throw failure(400, "INVALID_INPUT", "Invalid next order status.");
    }

    const updatedOrder = await getOne(supplierId, sellerOrderId, client);
    await client.query("COMMIT");
    transactionOpen = false;
    return updatedOrder;
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK");
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { getAll, getOne, updateStatus };
