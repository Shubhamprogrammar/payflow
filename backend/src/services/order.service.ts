import mongoose from "mongoose";
import { z } from "zod";
import { ORDER_STATUSES } from "../config/constants.js";
import { DownloadGrant } from "../models/download-grant.model.js";
import { Order, type OrderDocument } from "../models/order.model.js";
import { Product } from "../models/product.model.js";
import { Seller } from "../models/seller.model.js";
import { conflict, forbidden, notFound } from "../utils/errors.js";
import { objectIdSchema, paginationQuerySchema } from "../utils/validation.js";
import type { MarketplaceDeps } from "./store.service.js";

// ---------- what we send back ----------
// the customer never sees the platform commission or the seller's net amount.

const address = (order: OrderDocument) => {
  const a = order.shippingAddress;
  if (!a) return null;
  return {
    name: a.name,
    phone: a.phone,
    line1: a.line1,
    line2: a.line2 ?? null,
    city: a.city,
    state: a.state,
    postalCode: a.postalCode,
    country: a.country,
  };
};

const customerItem = (item: OrderDocument["items"][number]) => ({
  id: item._id.toString(),
  productId: item.productId.toString(),
  type: item.type,
  title: item.title,
  sku: item.sku ?? null,
  variantTitle: item.variantTitle ?? null,
  slotStart: item.slotStart ? item.slotStart.toISOString() : null,
  slotEnd: item.slotEnd ? item.slotEnd.toISOString() : null,
  quantity: item.quantity,
  unitPricePaise: item.unitPricePaise,
  discountPaise: item.discountPaise,
  lineTotalPaise: item.netPaise,
  taxRateBps: item.taxRateBps,
  taxPaise: item.taxPaise,
  shippingPaise: item.shippingPaise,
});

export const toCustomerOrder = (order: OrderDocument) => ({
  id: order._id.toString(),
  orderNumber: order.orderNumber,
  checkoutId: order.checkoutId.toString(),
  storeId: order.storeId.toString(),
  storeName: order.storeName,
  status: order.status,
  currency: order.currency,
  items: order.items.map(customerItem),
  coupon: order.coupon
    ? { code: order.coupon.code, discountPaise: order.coupon.discountPaise }
    : null,
  shippingAddress: address(order),
  totals: {
    itemsSubtotalPaise: order.totals.itemsSubtotalPaise,
    discountPaise: order.totals.discountPaise,
    shippingPaise: order.totals.shippingPaise,
    taxPaise: order.totals.taxPaise,
    totalPaise: order.totals.totalPaise,
  },
  createdAt: order.createdAt.toISOString(),
  closedAt: order.closedAt ? order.closedAt.toISOString() : null,
  paidAt: order.paidAt ? order.paidAt.toISOString() : null,
  refundedPaise: order.refundedPaise,
  refundPendingPaise: order.refundPendingPaise,
  refundedAt: order.refundedAt ? order.refundedAt.toISOString() : null,
});

// the seller and admins also see the money split
export const toSellerOrder = (order: OrderDocument) => ({
  ...toCustomerOrder(order),
  sellerId: order.sellerId.toString(),
  customerId: order.customerId.toString(),
  items: order.items.map((item) => ({
    ...customerItem(item),
    taxablePaise: item.taxablePaise,
    commissionBps: item.commissionBps,
    commissionPaise: item.commissionPaise,
  })),
  totals: {
    itemsSubtotalPaise: order.totals.itemsSubtotalPaise,
    discountPaise: order.totals.discountPaise,
    shippingPaise: order.totals.shippingPaise,
    taxPaise: order.totals.taxPaise,
    totalPaise: order.totals.totalPaise,
    commissionPaise: order.totals.commissionPaise,
    sellerNetPaise: order.totals.sellerNetPaise,
  },
});

// ---------- input schemas ----------

export const orderParamsSchema = z.object({ id: objectIdSchema });

export const orderItemParamsSchema = orderParamsSchema.extend({ itemId: objectIdSchema });

export const myOrdersQuerySchema = paginationQuerySchema.extend({
  status: z.enum(ORDER_STATUSES).optional(),
});

export const sellingOrdersQuerySchema = myOrdersQuerySchema.extend({
  storeId: objectIdSchema.optional(),
});

export const adminOrdersQuerySchema = sellingOrdersQuerySchema.extend({
  sellerId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
});

type Query = z.infer<typeof adminOrdersQuerySchema>;

const findPage = async (
  filter: Record<string, unknown>,
  query: { page: number; limit: number },
) => {
  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Order.countDocuments(filter),
  ]);
  return { orders, total };
};

const filterFrom = (query: Partial<Query>) => {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.storeId) filter.storeId = query.storeId;
  if (query.sellerId) filter.sellerId = query.sellerId;
  if (query.customerId) filter.customerId = query.customerId;
  return filter;
};

// ---------- customer ----------

export const listMyOrders = async (userId: string, query: z.infer<typeof myOrdersQuerySchema>) => {
  const { orders, total } = await findPage({ ...filterFrom(query), customerId: userId }, query);
  return { orders: orders.map(toCustomerOrder), total };
};

export const getMyOrder = async (userId: string, orderId: string) => {
  const order = await Order.findOne({ _id: orderId, customerId: userId });
  if (!order) throw notFound("Order not found");
  return toCustomerOrder(order);
};

// a short-lived link to a digital item the customer paid for. each call uses one
// download; the check and the count are one atomic update, so the seller's
// limit holds even with many clicks at the same moment.
export const getMyDownloadUrl = async (
  userId: string,
  orderId: string,
  itemId: string,
  deps: MarketplaceDeps,
) => {
  const order = await Order.findOne({ _id: orderId, customerId: userId });
  if (!order) throw notFound("Order not found");
  const item = order.items.find((i) => i._id.toString() === itemId && i.type === "DIGITAL");
  if (!item) throw notFound("Digital item not found in this order");
  // a partly refunded order keeps its downloads; a fully refunded one does not
  if (order.status === "REFUNDED") throw conflict("This order was refunded");
  if (order.status !== "PAID" && order.status !== "PARTIALLY_REFUNDED") {
    throw conflict("Downloads unlock once the order is paid");
  }

  // checked before counting, so a missing file never uses up a download
  const file = (await Product.findById(item.productId))?.digital?.file;
  if (!file) throw notFound("The seller has removed this file, please contact the store");

  const now = new Date();
  const grant = await DownloadGrant.findOneAndUpdate(
    {
      orderItemId: item._id,
      customerId: userId,
      revokedAt: null,
      // still inside the product's access period (null = no limit)
      $or: [{ expiresAt: null }, { expiresAt: mongoose.trusted({ $gt: now }) }],
      $expr: mongoose.trusted({
        $or: [{ $eq: ["$downloadLimit", null] }, { $lt: ["$downloadsUsed", "$downloadLimit"] }],
      }),
    },
    { $inc: { downloadsUsed: 1 }, $set: { lastDownloadedAt: now } },
    { returnDocument: "after" },
  );
  if (!grant) {
    const existing = await DownloadGrant.findOne({ orderItemId: item._id, customerId: userId });
    if (existing?.revokedAt) throw conflict("Download access was removed after a refund");
    if (existing?.expiresAt && existing.expiresAt <= now) {
      throw conflict("Download access for this item has expired");
    }
    if (existing) {
      throw conflict("You have used all the downloads for this item");
    }
    throw notFound("No download access for this item");
  }

  const expiresAt = new Date(now.getTime() + deps.config.storage.downloadUrlTtlSeconds * 1000);
  return {
    url: deps.storage.privateDownloadUrl(file.publicId, expiresAt),
    fileName: file.fileName,
    expiresAt: expiresAt.toISOString(),
    downloadsUsed: grant.downloadsUsed,
    downloadLimit: grant.downloadLimit ?? null,
  };
};

// ---------- seller ----------

// a suspended seller can still see their orders (they may need to ship them)
const sellerIdOf = async (userId: string) => {
  const seller = await Seller.findOne({ userId });
  if (!seller) throw forbidden("You do not have a seller profile");
  return seller._id;
};

export const listSellingOrders = async (
  userId: string,
  query: z.infer<typeof sellingOrdersQuerySchema>,
) => {
  const sellerId = await sellerIdOf(userId);
  const { orders, total } = await findPage({ ...filterFrom(query), sellerId }, query);
  return { orders: orders.map(toSellerOrder), total };
};

export const getSellingOrder = async (userId: string, orderId: string) => {
  const order = await Order.findOne({ _id: orderId, sellerId: await sellerIdOf(userId) });
  if (!order) throw notFound("Order not found");
  return toSellerOrder(order);
};

// ---------- admin ----------

export const listAllOrders = async (query: Query) => {
  const { orders, total } = await findPage(filterFrom(query), query);
  return { orders: orders.map(toSellerOrder), total };
};

export const getOrderForAdmin = async (orderId: string) => {
  const order = await Order.findById(orderId);
  if (!order) throw notFound("Order not found");
  return toSellerOrder(order);
};
