// mongoose is CJS: under this package's ESM ("type": "module") the named
// value exports do not resolve at runtime, so destructure the default.
import mongoose, { type InferSchemaType, type Model } from "mongoose";

const { Schema, model, models } = mongoose;

/**
 * A raw authentication event from the terminal — deliberately NOT a
 * check-in/check-out pair. Sessions are derived from these separately, so the
 * interpretation can be rewritten without re-fetching history the device may
 * have already rotated away.
 */
const punchSchema = new Schema(
  {
    deviceId: { type: String, required: true },

    /**
     * Per-device counter. Not globally unique, and it RESETS on factory reset.
     * If the device is ever reset again, either wipe this collection or add a
     * reset-generation field — do not assume monotonicity across resets.
     */
    serialNo: { type: Number, required: true },

    /** Null for stranger / failed-authentication events. This is normal. */
    employeeNo: { type: String, default: null },

    punchedAt: { type: Date, required: true },

    major: { type: Number, required: true },
    minor: { type: Number, required: true },

    /** The whole event, kept so a wrong minor mapping is a query, not a refetch. */
    raw: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// The idempotency guarantee that makes the overlapping poll window safe.
punchSchema.index({ deviceId: 1, serialNo: 1 }, { unique: true });

punchSchema.index({ employeeNo: 1, punchedAt: -1 });
punchSchema.index({ punchedAt: -1 });
punchSchema.index({ major: 1, minor: 1 });

export type IPunch = InferSchemaType<typeof punchSchema>;

export const Punch: Model<IPunch> =
  (models.Punch as Model<IPunch> | undefined) ?? model<IPunch>("Punch", punchSchema);
