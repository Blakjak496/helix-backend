import mongoose, { Schema, Document } from "mongoose";

export interface IAccount extends Document {
  createdAt: Date;
}

const AccountSchema = new Schema<IAccount>(
  {},
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const Account = mongoose.model<IAccount>("Account", AccountSchema);
