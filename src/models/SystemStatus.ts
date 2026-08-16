import mongoose, { Schema, Document } from "mongoose";

export interface ISystemStatus extends Document {
  status: 1 | 2 | 3;
}

const SystemStatusSchema = new Schema<ISystemStatus>(
  { status: { type: Number, required: true, enum: [1, 2, 3] } },
  { timestamps: true },
);

export const SystemStatus = mongoose.model<ISystemStatus>("SystemStatus", SystemStatusSchema);
