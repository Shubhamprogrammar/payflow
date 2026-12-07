import mongoose, { type ClientSession } from "mongoose";
import { z } from "zod";
import { MARKETPLACE_LIMITS, type CurrencyCode } from "../config/constants.js";
import { BookingSlot } from "../models/booking-slot.model.js";
import { Cart, type CartDocument } from "../models/cart.model.js";
import { Product, type ProductDocument } from "../models/product.model.js";
import { isBookableSlot } from "../utils/availability.js";
import { badRequest, conflict, forbidden, isDuplicateKeyError, notFound } from "../utils/errors.js";
import { createMoney, multiplyMoney, sumMoney } from "../utils/money.js";
import { objectIdSchema } from "../utils/validation.js";
import type { AuthUser } from "./auth.service.js";
import { availabilityFor } from "./product.service.js";

// ---------- input schemas ----------

const quantitySchema = z.number().int().min(1).max(MARKETPLACE_LIMITS.CART_QUANTITY_PER_LINE);

export const addCartItemSchema = z.object({
  productId: objectIdSchema,
  // physical products: which variant
  sku: z.string().trim().toUpperCase().min(1).max(64).optional(),
  // services: which slot (an ISO time from GET /products/:id/slots)
  slotStart: z.iso.datetime({ offset: true }).optional(),
  quantity: quantitySchema.default(1),
});

export const updateCartItemSchema = z.object({ quantity: quantitySchema });

export const cartItemParamsSchema = z.object({ itemId: objectIdSchema });

export type AddCartItemInput = z.infer<typeof addCartItemSchema>;

// ---------- pricing (pure, unit tested) ----------

export type CartIssue = "UNAVAILABLE" | "INSUFFICIENT_STOCK" | "SLOT_UNAVAILABLE";

export interface CartLineInput {
  id: string;
  productId: string;
  sku: string | null;
  slotStart: Date | null;
  quantity: number;
}

// the product data pricing needs. `listed` = published and its store is open.
export interface CartProductInfo {
  id: string;
  type: string;
  title: string;
  storeId: string;
  currency: CurrencyCode;
  imageUrl: string | null;
  listed: boolean;
  physical: {
    variants: { sku: string; title: string; pricePaise: number; available: number }[];
  } | null;
  digitalPricePaise: number | null;
  service: {
    pricePaise: number;
    durationMinutes: number;
    isBookable: (start: Date) => boolean;
  } | null;
}

// prices every line from the CURRENT product data, never from what the cart
// stored. lines with a problem are shown but left out of the subtotal, so the
// user sees exactly what checkout would charge.
export const priceCart = (
  lines: CartLineInput[],
  products: Map<string, CartProductInfo>,
  currency: CurrencyCode,
) => {
  const priced = lines.map((line) => {
    const product = products.get(line.productId);
    let unitPricePaise = 0;
    let issue: CartIssue | null = null;
    let variantTitle: string | null = null;
    let slotEnd: string | null = null;
    let maxQuantity = 1;

    if (!product?.listed || product.currency !== currency) {
      issue = "UNAVAILABLE";
    } else if (product.type === "PHYSICAL") {
      const variant = product.physical?.variants.find((v) => v.sku === line.sku);
      if (!variant) {
        issue = "UNAVAILABLE";
      } else {
        unitPricePaise = variant.pricePaise;
        variantTitle = variant.title;
        maxQuantity = Math.min(variant.available, MARKETPLACE_LIMITS.CART_QUANTITY_PER_LINE);
        if (variant.available < line.quantity) issue = "INSUFFICIENT_STOCK";
      }
    } else if (product.type === "DIGITAL") {
      unitPricePaise = product.digitalPricePaise ?? 0;
    } else if (product.service) {
      unitPricePaise = product.service.pricePaise;
      if (!line.slotStart || !product.service.isBookable(line.slotStart)) {
        issue = "SLOT_UNAVAILABLE";
      } else {
        slotEnd = new Date(
          line.slotStart.getTime() + product.service.durationMinutes * 60_000,
        ).toISOString();
      }
    }

    const lineTotal = multiplyMoney(createMoney(unitPricePaise, currency), line.quantity);
    return {
      id: line.id,
      productId: line.productId,
      type: product?.type ?? null,
      title: product?.title ?? "Unavailable product",
      storeId: product?.storeId ?? null,
      imageUrl: product?.imageUrl ?? null,
      sku: line.sku,
      variantTitle,
      slotStart: line.slotStart ? line.slotStart.toISOString() : null,
      slotEnd,
      quantity: line.quantity,
      maxQuantity,
      unitPricePaise,
      lineTotalPaise: lineTotal.amountPaise,
      issue,
    };
  });

  const payable = priced.filter((line) => line.issue === null);
  const subtotal = sumMoney(
    payable.map((line) => createMoney(line.lineTotalPaise, currency)),
    currency,
  );

  return {
    currency,
    items: priced,
    itemCount: payable.reduce((count, line) => count + line.quantity, 0),
    subtotalPaise: subtotal.amountPaise,
    hasIssues: priced.some((line) => line.issue !== null),
  };
};

// ---------- helpers ----------

// "productId|2026-12-10T03:30:00.000Z", the key of one service slot
export const slotKey = (productId: string, start: Date) => `${productId}|${start.toISOString()}`;

// the slots (from these cart lines) that have no place left
export const findFullSlots = async (
  lines: { productId: string; slotStart: Date | null }[],
  products: Map<string, ProductDocument>,
  session?: ClientSession,
) => {
  const wanted = lines.filter((line) => line.slotStart !== null);
  if (wanted.length === 0) return new Set<string>();
  const counters = await BookingSlot.find(
    {
      // $or with plain values only, so sanitizeFilter has nothing to strip
      $or: wanted.map((line) => ({ productId: line.productId, slotStart: line.slotStart })),
    },
    null,
    { session },
  );
  const full = new Set<string>();
  for (const counter of counters) {
    const productId = counter.productId.toString();
    const capacity = products.get(productId)?.service?.capacity ?? 0;
    if (counter.booked >= capacity) full.add(slotKey(productId, counter.slotStart));
  }
  return full;
};

const toProductInfo = (
  product: ProductDocument,
  now: Date,
  fullSlots: Set<string>,
): CartProductInfo => {
  const availability = availabilityFor(product);
  const id = product._id.toString();
  return {
    id,
    type: product.type,
    title: product.title,
    storeId: product.storeId.toString(),
    currency: product.currency,
    imageUrl: product.images[0]?.url ?? null,
    listed: product.status === "PUBLISHED" && product.storeVisible,
    physical: product.physical
      ? {
          variants: product.physical.variants.map((v) => ({
            sku: v.sku,
            title: v.title,
            pricePaise: v.pricePaise,
            available: v.available,
          })),
        }
      : null,
    digitalPricePaise: product.digital?.pricePaise ?? null,
    service:
      product.service && availability
        ? {
            pricePaise: product.service.pricePaise,
            durationMinutes: product.service.durationMinutes,
            isBookable: (start) =>
              !fullSlots.has(slotKey(id, start)) && isBookableSlot(availability, start, now),
          }
        : null,
  };
};

const emptyCart = () => ({
  currency: null,
  items: [],
  itemCount: 0,
  subtotalPaise: 0,
  hasIssues: false,
});

// loads the cart with its products and prices it from current data.
// checkout uses the same function (inside its transaction) so the cart page and
// the checkout can never disagree about a price.
export const loadPricedCart = async (userId: string, session?: ClientSession) => {
  const cart = await Cart.findOne({ userId }, null, { session });
  if (!cart || cart.items.length === 0 || !cart.currency) return null;

  const ids = cart.items.map((item) => item.productId);
  const found = await Product.find({ _id: mongoose.trusted({ $in: ids }) }, null, { session });
  const products = new Map(found.map((p) => [p._id.toString(), p]));
  const lines = cart.items.map((item) => ({
    id: item._id.toString(),
    productId: item.productId.toString(),
    sku: item.sku ?? null,
    slotStart: item.slotStart ?? null,
    quantity: item.quantity,
  }));

  const fullSlots = await findFullSlots(lines, products, session);
  const now = new Date();
  const infos = new Map(
    [...products.entries()].map(([id, p]) => [id, toProductInfo(p, now, fullSlots)]),
  );
  return {
    cart,
    currency: cart.currency,
    products,
    priced: priceCart(lines, infos, cart.currency),
  };
};

const priceCartDocument = async (cart: CartDocument | null) => {
  if (!cart) return emptyCart();
  return (await loadPricedCart(cart.userId.toString()))?.priced ?? emptyCart();
};

// saving fails if another request changed the cart since we loaded it
// (optimisticConcurrency on the model), or if two requests created it at once
const saveCart = async (cart: CartDocument) => {
  try {
    await cart.save();
  } catch (error) {
    if (error instanceof mongoose.Error.VersionError || isDuplicateKeyError(error)) {
      throw conflict("Your cart was changed by another request, please try again");
    }
    throw error;
  }
};

const findItem = (cart: CartDocument | null, itemId: string) => {
  const item = cart?.items.find((i) => i._id.toString() === itemId);
  if (!cart || !item) throw notFound("Cart item not found");
  return { cart, item };
};

// ---------- actions ----------

export const getCart = async (userId: string) =>
  (await loadPricedCart(userId))?.priced ?? emptyCart();

export const addCartItem = async (user: AuthUser, input: AddCartItemInput) => {
  const product = await Product.findOne({
    _id: input.productId,
    status: "PUBLISHED",
    storeVisible: true,
  });
  if (!product) throw notFound("Product is not available");
  if (product.ownerUserId.toString() === user.id) {
    throw forbidden("You cannot buy from your own store");
  }

  let sku: string | null = null;
  let slotStart: Date | null = null;
  let quantity = input.quantity;

  if (product.type === "PHYSICAL") {
    if (!input.sku) throw badRequest("Choose a variant (sku)");
    const variant = product.physical?.variants.find((v) => v.sku === input.sku);
    if (!variant) throw notFound("Variant not found");
    sku = variant.sku;
  } else if (product.type === "DIGITAL") {
    // one copy is enough, you cannot buy the same download twice
    quantity = 1;
  } else {
    if (!input.slotStart) throw badRequest("Choose a time slot (slotStart)");
    const availability = availabilityFor(product);
    slotStart = new Date(input.slotStart);
    if (!availability || !isBookableSlot(availability, slotStart, new Date())) {
      throw conflict("This time slot is not available");
    }
    const counter = await BookingSlot.findOne({ productId: product._id, slotStart });
    if (counter && counter.booked >= availability.capacity) {
      throw conflict("This time slot is fully booked");
    }
    quantity = 1;
  }

  const cart =
    (await Cart.findOne({ userId: user.id })) ?? new Cart({ userId: user.id, items: [] });

  // one checkout is paid in one currency
  if (cart.items.length > 0 && cart.currency && cart.currency !== product.currency) {
    throw conflict(
      `Your cart is in ${cart.currency}, this product is priced in ${product.currency}`,
    );
  }

  const existing = cart.items.find(
    (item) =>
      item.productId.toString() === product._id.toString() &&
      (item.sku ?? null) === sku &&
      (item.slotStart?.getTime() ?? null) === (slotStart?.getTime() ?? null),
  );

  let newQuantity = quantity;
  if (existing) {
    if (product.type !== "PHYSICAL") throw conflict("This item is already in your cart");
    newQuantity = existing.quantity + quantity;
  } else if (cart.items.length >= MARKETPLACE_LIMITS.CART_LINES) {
    throw conflict(`A cart can hold at most ${MARKETPLACE_LIMITS.CART_LINES} different items`);
  }

  if (newQuantity > MARKETPLACE_LIMITS.CART_QUANTITY_PER_LINE) {
    throw conflict(`At most ${MARKETPLACE_LIMITS.CART_QUANTITY_PER_LINE} of one item per order`);
  }
  // a friendly early check only. stock is really reserved at checkout (phase 4).
  if (sku) {
    const available = product.physical?.variants.find((v) => v.sku === sku)?.available ?? 0;
    if (newQuantity > available) throw conflict(`Only ${available} left in stock`);
  }

  if (existing) {
    existing.quantity = newQuantity;
  } else {
    cart.items.push({
      productId: product._id,
      type: product.type,
      sku,
      slotStart,
      quantity,
      addedAt: new Date(),
    });
  }
  cart.currency = product.currency;
  await saveCart(cart);
  return priceCartDocument(cart);
};

export const updateCartItem = async (user: AuthUser, itemId: string, quantity: number) => {
  const { cart, item } = findItem(await Cart.findOne({ userId: user.id }), itemId);
  if (item.type !== "PHYSICAL" && quantity !== 1) {
    throw badRequest("Digital products and bookings always have quantity 1");
  }
  if (item.type === "PHYSICAL") {
    const product = await Product.findById(item.productId);
    const available = product?.physical?.variants.find((v) => v.sku === item.sku)?.available ?? 0;
    if (quantity > available) throw conflict(`Only ${available} left in stock`);
  }
  item.quantity = quantity;
  await saveCart(cart);
  return priceCartDocument(cart);
};

export const removeCartItem = async (user: AuthUser, itemId: string) => {
  const { cart, item } = findItem(await Cart.findOne({ userId: user.id }), itemId);
  cart.items.pull(item._id);
  if (cart.items.length === 0) cart.currency = null;
  await saveCart(cart);
  return priceCartDocument(cart);
};

export const clearCart = async (user: AuthUser) => {
  await Cart.updateOne({ userId: user.id }, { $set: { items: [], currency: null } });
  return emptyCart();
};
