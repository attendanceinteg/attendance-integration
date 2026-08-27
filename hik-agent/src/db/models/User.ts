import mongoose, { type InferSchemaType, type Model } from "mongoose";

const { Schema, model, models } = mongoose;

/**
 * Mirror of attendance-viewer/models/User.ts, used only by the staff import
 * script. The dashboard owns this collection; the agent never writes to it
 * outside that explicitly-run script.
 */
const userSchema = new Schema(
  {
    fullname: { type: String, required: true },
    biometricId: { type: String, required: true, unique: true },
    email: { type: String },
    phone: { type: String },
    address: { type: String },
    department: { type: Schema.Types.ObjectId, ref: "Department" },
    position: { type: String },
    joinDate: { type: Date },
    deviceUserId: { type: String },
    isBlacklisted: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    blacklistReason: { type: String },
  },
  { timestamps: true }
);

export type IUser = InferSchemaType<typeof userSchema>;

export const User: Model<IUser> =
  (models.User as Model<IUser> | undefined) ?? model<IUser>("User", userSchema);
