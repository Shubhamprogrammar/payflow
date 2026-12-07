import type { Schema } from "mongoose";

// posted ledger rows are never changed or removed: a mistake is fixed with a
// reversal journal. this blocks every mongoose write except inserts, so a bug
// (or a future "quick fix") cannot rewrite history through the models.
const BLOCKED = [
  "updateOne",
  "updateMany",
  "findOneAndUpdate",
  "replaceOne",
  "findOneAndReplace",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
] as const;

export const appendOnly = (schema: Schema, name: string) => {
  const refuse = () => {
    throw new Error(`${name} rows are append-only: post a reversal instead`);
  };
  for (const op of BLOCKED) {
    schema.pre(op, { document: false, query: true }, refuse);
  }
  // document.deleteOne() and saving a loaded document again
  schema.pre("deleteOne", { document: true, query: false }, refuse);
  schema.pre("save", function () {
    if (!this.isNew) refuse();
  });
  schema.pre("bulkWrite", refuse);
};
