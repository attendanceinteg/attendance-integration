// mongoose is CJS: under this package's ESM ("type": "module") the named
// value exports do not resolve at runtime, so destructure the default.
import mongoose, { type InferSchemaType, type Model } from "mongoose";

const { Schema, model, models } = mongoose;

/**
 * One row per terminal. Holds the poll cursor so a restart resumes where it
 * left off instead of replaying history or losing a gap (spec section 5).
 */
const deviceSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    host: { type: String, required: true },
    serialNumber: { type: String },
    model: { type: String },
    firmwareVersion: { type: String },

    lastCursor: { type: Date },
    lastSeenAt: { type: Date },
    lastSuccessAt: { type: Date },
    lastError: { type: String, default: null },
    consecutiveFailures: { type: Number, default: 0 },
  },
  { timestamps: true, _id: false }
);

export type IDevice = InferSchemaType<typeof deviceSchema>;

export const Device: Model<IDevice> =
  (models.Device as Model<IDevice> | undefined) ?? model<IDevice>("Device", deviceSchema);
