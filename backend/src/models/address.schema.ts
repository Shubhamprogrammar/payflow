import { Schema } from "mongoose";

// a delivery address copied into checkouts and orders (a snapshot: editing an
// address book later must not change where an old order was sent)
export const shippingAddressSchema = new Schema(
  {
    name: { type: String, required: true },
    phone: { type: String, required: true },
    line1: { type: String, required: true },
    line2: { type: String, default: null },
    city: { type: String, required: true },
    state: { type: String, required: true },
    postalCode: { type: String, required: true },
    country: { type: String, required: true },
  },
  { _id: false },
);

// money totals of one order or a whole checkout, all in paise
export const totalsSchema = new Schema(
  {
    itemsSubtotalPaise: { type: Number, required: true },
    discountPaise: { type: Number, required: true },
    shippingPaise: { type: Number, required: true },
    totalPaise: { type: Number, required: true },
    taxPaise: { type: Number, required: true },
    commissionPaise: { type: Number, required: true },
    sellerNetPaise: { type: Number, required: true },
  },
  { _id: false },
);
