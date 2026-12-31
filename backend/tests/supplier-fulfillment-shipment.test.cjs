"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../src/config/db");
const supplierOrdersService = require("../src/services/supplier/orders.service");
const supplierOrdersController = require("../src/controllers/supplier/orders.controller");
const buyerOrderDetailRepository = require("../src/services/buyer/orders/orderDetail.repository");
const buyerOrdersRepository = require("../src/services/buyer/orders/orders.repository");

const originalConnect = pool.connect;
const originalQuery = pool.query;

function createRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createFakeTransaction(responder) {
  const executed = [];
  let released = false;
  pool.connect = async () => ({
    async query(sql, params) {
      const normalized = sql.trim();
      executed.push({ sql: normalized, params });
      if (normalized === "BEGIN" || normalized === "COMMIT" || normalized === "ROLLBACK") {
        return { rowCount: 0, rows: [] };
      }
      return responder(normalized, params);
    },
    release() {
      released = true;
    },
  });
  return {
    executed,
    isReleased: () => released,
  };
}

function futureDateString(daysAhead = 5) {
  return new Date(Date.now() + daysAhead * 86400_000).toISOString().slice(0, 10);
}

test.after(async () => {
  pool.connect = originalConnect;
  pool.query = originalQuery;
  await pool.end().catch(() => {});
});

test("PostgreSQL queries for supplier fulfillment and shipments prepare cleanly on local DB", async (t) => {
  const host = String(pool.options?.host || "");
  const isSafeLocal = ["localhost", "127.0.0.1", "::1"].includes(host) && !process.env.DATABASE_URL;
  if (!isSafeLocal) {
    t.skip("Refusing non-local database target; PostgreSQL PREPARE check skipped.");
    return;
  }

  let client;
  try {
    client = await originalConnect.call(pool);
  } catch {
    t.skip("Local PostgreSQL is unreachable; PostgreSQL PREPARE check skipped.");
    return;
  }

  try {
    await client.query(`
      PREPARE test_lock_seller_order AS
      SELECT so.seller_order_id, so.order_id, so.supplier_id, so.status, so.processing_at,
             p.status AS payment_status,
             sh.shipment_id, sh.carrier, sh.tracking_number,
             sh.shipped_at, sh.estimated_delivery_at, sh.delivered_at
      FROM public.seller_orders so
      LEFT JOIN public.payments p ON p.order_id = so.order_id
      LEFT JOIN public.shipments sh ON sh.seller_order_id = so.seller_order_id
      WHERE so.supplier_id = $1 AND so.seller_order_id = $2
      FOR UPDATE OF so
    `);
    await client.query(`
      PREPARE test_insert_shipment AS
      INSERT INTO public.shipments (seller_order_id, carrier, tracking_number, shipped_at, estimated_delivery_at)
      VALUES ($1, $2, $3, CURRENT_TIMESTAMP, $4)
      RETURNING shipment_id
    `);
    await client.query(`
      PREPARE test_deliver_shipment AS
      UPDATE public.shipments
      SET delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP)
      WHERE shipment_id = $1 AND seller_order_id = $2 AND delivered_at IS NULL
      RETURNING shipment_id
    `);
  } finally {
    await client.query("DEALLOCATE ALL").catch(() => {});
    client.release();
  }
});

test("1 & 2: Pending and cancelled payments block fulfillment transitions with 409 and rollback", async () => {
  for (const paymentStatus of ["PENDING", "CANCELLED"]) {
    const trace = createFakeTransaction((sql) => {
      if (sql.includes("FOR UPDATE OF so")) {
        return {
          rowCount: 1,
          rows: [{ seller_order_id: "101", order_id: "201", supplier_id: "5", status: "CONFIRMED", payment_status: paymentStatus, shipment_id: null }],
        };
      }
      throw new Error(`Unexpected write SQL: ${sql}`);
    });

    const req = { supplierId: "5", params: { sellerOrderId: "101" }, body: { status: "PROCESSING" } };
    const res = createRes();
    await supplierOrdersController.updateStatus(req, res);

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error.code, paymentStatus === "CANCELLED" ? "PAYMENT_CANCELLED" : "PAYMENT_PENDING");
    assert.equal(trace.executed[0].sql, "BEGIN");
    assert.equal(trace.executed.at(-1).sql, "ROLLBACK");
    assert.equal(trace.isReleased(), true);
  }
});

test("3: Paid order advances CONFIRMED -> PROCESSING and records processing_at", async () => {
  const trace = createFakeTransaction((sql, params) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{ seller_order_id: "101", order_id: "201", supplier_id: "5", status: "CONFIRMED", payment_status: "SUCCEEDED", shipment_id: null }],
      };
    }
    if (sql.includes("UPDATE public.seller_orders") && sql.includes("SET status = 'PROCESSING'")) {
      assert.deepEqual(params, ["101", "5"]);
      assert.match(sql, /COALESCE\(processing_at,\s*CURRENT_TIMESTAMP\)/);
      return { rowCount: 1, rows: [{ seller_order_id: "101" }] };
    }
    if (sql.includes("FROM seller_orders so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "101", order_id: "201", supplier_id: "5",
          status: "PROCESSING", processing_at: "2026-12-31T04:00:00.000Z",
          payment_status: "SUCCEEDED", shipment_id: null, carrier: null, tracking_number: null,
        }],
      };
    }
    if (sql.includes("FROM order_items oi")) {
      return { rowCount: 1, rows: [{ order_item_id: "301", seller_order_id: "101" }] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });

  const req = { supplierId: "5", params: { sellerOrderId: "101" }, body: { status: "PROCESSING" } };
  const res = createRes();
  await supplierOrdersController.updateStatus(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.status, "PROCESSING");
  assert.equal(res.body.data.processing_at, "2026-12-31T04:00:00.000Z");
  assert.equal(trace.executed.at(-1).sql, "COMMIT");
  assert.equal(trace.isReleased(), true);
});

test("4: Valid shipment information creates one Shipment and advances PROCESSING -> SHIPPED atomically", async () => {
  const eta = futureDateString(4);
  let insertedParams = null;

  const trace = createFakeTransaction((sql, params) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{ seller_order_id: "101", order_id: "201", supplier_id: "5", status: "PROCESSING", payment_status: "SUCCEEDED", shipment_id: null }],
      };
    }
    if (sql.includes("INSERT INTO public.shipments")) {
      insertedParams = params;
      return { rowCount: 1, rows: [{ shipment_id: "77" }] };
    }
    if (sql.includes("UPDATE public.seller_orders") && sql.includes("SET status = 'SHIPPED'")) {
      assert.deepEqual(params, ["101", "5"]);
      return { rowCount: 1, rows: [{ seller_order_id: "101" }] };
    }
    if (sql.includes("FROM seller_orders so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "101", order_id: "201", supplier_id: "5",
          status: "SHIPPED", processing_at: "2026-12-31T04:00:00.000Z",
          payment_status: "SUCCEEDED", shipment_id: "77",
          carrier: "DHL Express", tracking_number: "AWB-88421901",
          shipped_at: "2026-12-31T05:00:00.000Z",
          estimated_delivery_at: `${eta}T00:00:00.000Z`, delivered_at: null,
        }],
      };
    }
    if (sql.includes("FROM order_items oi")) {
      return { rowCount: 1, rows: [{ order_item_id: "301", seller_order_id: "101" }] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });

  const req = {
    supplierId: "5",
    params: { sellerOrderId: "101" },
    body: {
      status: "SHIPPED",
      carrier: "  DHL Express  ",
      tracking_number: "  AWB-88421901  ",
      estimated_delivery_at: eta,
    },
  };
  const res = createRes();
  await supplierOrdersController.updateStatus(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(insertedParams, ["101", "DHL Express", "AWB-88421901", `${eta}T00:00:00.000Z`]);
  assert.equal(res.body.data.status, "SHIPPED");
  assert.equal(res.body.data.shipment_id, "77");
  assert.equal(res.body.data.carrier, "DHL Express");
  assert.equal(res.body.data.tracking_number, "AWB-88421901");
  assert.equal(trace.executed.filter((q) => q.sql.includes("INSERT INTO public.shipments")).length, 1);
  assert.equal(trace.executed.at(-1).sql, "COMMIT");
  assert.equal(trace.isReleased(), true);
});

test("5: Invalid shipment payloads are rejected with 400 INVALID_INPUT before hitting DB", async () => {
  let dbCalled = false;
  pool.connect = async () => {
    dbCalled = true;
    throw new Error("DB should not be called for invalid input");
  };

  const invalidBodies = [
    { status: "SHIPPED" },
    { status: "SHIPPED", carrier: "   ", tracking_number: "AWB-1" },
    { status: "SHIPPED", carrier: "DHL", tracking_number: "" },
    { status: "SHIPPED", carrier: "A".repeat(101), tracking_number: "AWB-1" },
    { status: "SHIPPED", carrier: "DHL", tracking_number: "T".repeat(151) },
    { status: "SHIPPED", carrier: "DHL\nEvil", tracking_number: "AWB-1" },
    { status: "SHIPPED", carrier: "DHL", tracking_number: "AWB-1", estimated_delivery_at: "2026-02-30" },
    { status: "SHIPPED", carrier: "DHL", tracking_number: "AWB-1", estimated_delivery_at: "2020-01-01" },
    { status: "SHIPPED", carrier: "DHL", tracking_number: "AWB-1", extra_field: "nope" },
    { status: "PROCESSING", carrier: "DHL", tracking_number: "AWB-1" },
    { status: "DELIVERED", carrier: "DHL" },
  ];

  for (const body of invalidBodies) {
    const res = createRes();
    await supplierOrdersController.updateStatus({ supplierId: "5", params: { sellerOrderId: "101" }, body }, res);
    assert.equal(res.statusCode, 400, `Expected 400 for body ${JSON.stringify(body)}`);
    assert.equal(res.body.error.code, "INVALID_INPUT");
  }
  assert.equal(dbCalled, false);
});

test("6: Different Supplier cannot modify another supplier's SellerOrder (404 ORDER_NOT_FOUND)", async () => {
  const trace = createFakeTransaction((sql, params) => {
    if (sql.includes("FOR UPDATE OF so")) {
      assert.deepEqual(params, ["999", "101"]);
      return { rowCount: 0, rows: [] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });

  const res = createRes();
  await supplierOrdersController.updateStatus(
    { supplierId: "999", params: { sellerOrderId: "101" }, body: { status: "PROCESSING" } },
    res
  );

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error.code, "ORDER_NOT_FOUND");
  assert.equal(trace.executed.at(-1).sql, "ROLLBACK");
  assert.equal(trace.isReleased(), true);
});

test("7: Duplicate or concurrent shipment attempts do not create duplicate shipments or overwrite timestamps", async () => {
  // Case A: Concurrent second SHIPPED request sees status already SHIPPED under FOR UPDATE lock
  const concurrentTrace = createFakeTransaction((sql) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "101", order_id: "201", supplier_id: "5",
          status: "SHIPPED", payment_status: "SUCCEEDED", shipment_id: "77",
        }],
      };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  await assert.rejects(
    () => supplierOrdersService.updateStatus("5", "101", "SHIPPED", { carrier: "DHL", tracking_number: "AWB-1", estimated_delivery_at: null }),
    { code: "INVALID_TRANSITION", statusCode: 409 }
  );
  assert.equal(concurrentTrace.executed.at(-1).sql, "ROLLBACK");

  // Case B: Existing shipment_id on PROCESSING order prevents duplicate insert
  const existingShipmentTrace = createFakeTransaction((sql) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "101", order_id: "201", supplier_id: "5",
          status: "PROCESSING", payment_status: "SUCCEEDED", shipment_id: "77",
        }],
      };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  await assert.rejects(
    () => supplierOrdersService.updateStatus("5", "101", "SHIPPED", { carrier: "DHL", tracking_number: "AWB-1", estimated_delivery_at: null }),
    { code: "SHIPMENT_ALREADY_EXISTS", statusCode: 409 }
  );
  assert.equal(existingShipmentTrace.executed.at(-1).sql, "ROLLBACK");

  // Case C: Duplicate (carrier, tracking_number) unique constraint violation rolls back cleanly
  const dupTrackingTrace = createFakeTransaction((sql) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{ seller_order_id: "102", order_id: "202", supplier_id: "5", status: "PROCESSING", payment_status: "SUCCEEDED", shipment_id: null }],
      };
    }
    if (sql.includes("INSERT INTO public.shipments")) {
      const err = new Error("duplicate key");
      err.code = "23505";
      err.constraint = "uq_shipments_carrier_tracking";
      throw err;
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  await assert.rejects(
    () => supplierOrdersService.updateStatus("5", "102", "SHIPPED", { carrier: "DHL", tracking_number: "AWB-1", estimated_delivery_at: null }),
    { code: "DUPLICATE_TRACKING_NUMBER", statusCode: 409 }
  );
  assert.equal(dupTrackingTrace.executed.at(-1).sql, "ROLLBACK");
});

test("8: Failed database write rolls back both shipment insert and seller_order update", async () => {
  const rollbackShipTrace = createFakeTransaction((sql) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{ seller_order_id: "101", order_id: "201", supplier_id: "5", status: "PROCESSING", payment_status: "SUCCEEDED", shipment_id: null }],
      };
    }
    if (sql.includes("INSERT INTO public.shipments")) {
      return { rowCount: 1, rows: [{ shipment_id: "88" }] };
    }
    if (sql.includes("UPDATE public.seller_orders")) {
      throw new Error("simulated DB write failure");
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });

  await assert.rejects(
    () => supplierOrdersService.updateStatus("5", "101", "SHIPPED", { carrier: "FedEx", tracking_number: "FDX-99", estimated_delivery_at: null }),
    { message: "simulated DB write failure" }
  );
  assert.equal(rollbackShipTrace.executed[0].sql, "BEGIN");
  assert.equal(rollbackShipTrace.executed.at(-1).sql, "ROLLBACK");
  assert.equal(rollbackShipTrace.isReleased(), true);

  const rollbackDeliverTrace = createFakeTransaction((sql) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{ seller_order_id: "101", order_id: "201", supplier_id: "5", status: "SHIPPED", payment_status: "SUCCEEDED", shipment_id: "88", delivered_at: null }],
      };
    }
    if (sql.includes("UPDATE public.shipments")) {
      return { rowCount: 1, rows: [{ shipment_id: "88" }] };
    }
    if (sql.includes("UPDATE public.seller_orders")) {
      return { rowCount: 0, rows: [] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });

  await assert.rejects(
    () => supplierOrdersService.updateStatus("5", "101", "DELIVERED"),
    { code: "ORDER_CHANGED", statusCode: 409 }
  );
  assert.equal(rollbackDeliverTrace.executed.at(-1).sql, "ROLLBACK");
  assert.equal(rollbackDeliverTrace.isReleased(), true);
});

test("9: Delivery confirmation records delivered_at atomically and blocks legacy SHIPPED orders without shipment", async () => {
  // Normal SHIPPED -> DELIVERED
  const deliverTrace = createFakeTransaction((sql, params) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "101", order_id: "201", supplier_id: "5",
          status: "SHIPPED", payment_status: "SUCCEEDED", shipment_id: "77", delivered_at: null,
        }],
      };
    }
    if (sql.includes("UPDATE public.shipments")) {
      assert.deepEqual(params, ["77", "101"]);
      assert.match(sql, /COALESCE\(delivered_at,\s*CURRENT_TIMESTAMP\)/);
      return { rowCount: 1, rows: [{ shipment_id: "77" }] };
    }
    if (sql.includes("UPDATE public.seller_orders") && sql.includes("SET status = 'DELIVERED'")) {
      assert.deepEqual(params, ["101", "5"]);
      return { rowCount: 1, rows: [{ seller_order_id: "101" }] };
    }
    if (sql.includes("FROM seller_orders so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "101", order_id: "201", supplier_id: "5",
          status: "DELIVERED", payment_status: "SUCCEEDED",
          shipment_id: "77", carrier: "DHL Express", tracking_number: "AWB-88421901",
          shipped_at: "2026-12-31T05:00:00.000Z", delivered_at: "2026-12-31T12:00:00.000Z",
        }],
      };
    }
    if (sql.includes("FROM order_items oi")) {
      return { rowCount: 1, rows: [{ order_item_id: "301", seller_order_id: "101" }] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  });

  const res = createRes();
  await supplierOrdersController.updateStatus(
    { supplierId: "5", params: { sellerOrderId: "101" }, body: { status: "DELIVERED" } },
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.status, "DELIVERED");
  assert.equal(res.body.data.delivered_at, "2026-12-31T12:00:00.000Z");
  assert.equal(deliverTrace.executed.at(-1).sql, "COMMIT");

  // Legacy SHIPPED order with no shipment_id must fail cleanly without fabricating a shipment
  const legacyTrace = createFakeTransaction((sql) => {
    if (sql.includes("FOR UPDATE OF so")) {
      return {
        rowCount: 1,
        rows: [{
          seller_order_id: "109", order_id: "209", supplier_id: "5",
          status: "SHIPPED", payment_status: "SUCCEEDED", shipment_id: null, delivered_at: null,
        }],
      };
    }
    throw new Error(`Should not write for legacy SHIPPED without shipment: ${sql}`);
  });
  const legacyRes = createRes();
  await supplierOrdersController.updateStatus(
    { supplierId: "5", params: { sellerOrderId: "109" }, body: { status: "DELIVERED" } },
    legacyRes
  );
  assert.equal(legacyRes.statusCode, 409);
  assert.equal(legacyRes.body.error.code, "SHIPMENT_REQUIRED");
  assert.equal(legacyTrace.executed.at(-1).sql, "ROLLBACK");
});

test("10 & 11: Buyer repositories expose per-supplier shipments and derive conservative multi-supplier primary_status", async () => {
  // Verify buyer orderDetail repository returns independent seller_orders with shipment fields + legacy null safety
  pool.query = async (sql) => {
    if (sql.includes("FROM orders o") && sql.includes("WHERE o.order_id = $1 AND o.buyer_company_id = $2")) {
      return { rows: [{ order_id: "501", order_number: "ORD-501", buyer_company_id: "12", currency: "USD", grand_total: "2000.00" }] };
    }
    if (sql.includes("LEFT JOIN shipments sh ON so.seller_order_id = sh.seller_order_id")) {
      return {
        rows: [
          {
            seller_order_id: "601", order_id: "501", supplier_id: "1",
            supplier_name_snapshot: "Alpha Aero", status: "DELIVERED",
            shipment_id: "701", carrier: "DHL Express", tracking_number: "AWB-111",
            shipped_at: "2026-12-30T10:00:00.000Z", estimated_delivery_at: "2027-01-02T00:00:00.000Z",
            delivered_at: "2026-12-31T08:00:00.000Z",
          },
          {
            seller_order_id: "602", order_id: "501", supplier_id: "2",
            supplier_name_snapshot: "Beta Engines", status: "CONFIRMED",
            shipment_id: null, carrier: null, tracking_number: null,
            shipped_at: null, estimated_delivery_at: null, delivered_at: null,
          },
        ],
      };
    }
    if (sql.includes("FROM order_items oi")) {
      return { rows: [{ order_item_id: "801", seller_order_id: "601" }] };
    }
    if (sql.includes("FROM payments")) {
      return { rows: [{ payment_id: "901", order_id: "501", payment_method: "SIMULATION", status: "SUCCEEDED", paid_at: "2026-12-29T09:00:00.000Z" }] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  const detail = await buyerOrderDetailRepository.getOrderDetailById("501", "12");
  assert.equal(detail.seller_orders.length, 2);
  assert.equal(detail.seller_orders[0].carrier, "DHL Express");
  assert.equal(detail.seller_orders[0].delivered_at, "2026-12-31T08:00:00.000Z");
  assert.equal(detail.seller_orders[1].status, "CONFIRMED");
  assert.equal(detail.seller_orders[1].shipment_id, null);

  // Verify buyer orders list SQL orders CONFIRMED before PROCESSING in primary_status derivation
  let capturedListSql = "";
  pool.query = async (sql) => {
    if (sql.includes("COUNT(DISTINCT o.order_id)")) {
      return { rows: [{ total_all: 1, confirmed: 1, processing: 1, shipped: 0, delivered: 0 }] };
    }
    if (sql.includes("SELECT COUNT(*)::INT AS total FROM orders")) {
      return { rows: [{ total: 1 }] };
    }
    capturedListSql = sql;
    return { rows: [{ order_id: "501", primary_status: "CONFIRMED" }] };
  };

  const listResult = await buyerOrdersRepository.getBuyerOrders({
    companyId: "12", status: "ALL", search: "", page: 1, limit: 10,
  });
  assert.equal(listResult.orders[0].primary_status, "CONFIRMED");
  const confirmedPos = capturedListSql.indexOf("BOOL_OR(status = 'CONFIRMED')");
  const processingPos = capturedListSql.indexOf("BOOL_OR(status = 'PROCESSING')");
  assert.ok(confirmedPos > 0 && processingPos > confirmedPos, "CONFIRMED must precede PROCESSING in primary_status CASE");
});
