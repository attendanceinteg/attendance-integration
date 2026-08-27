import { Schema, model, models, type InferSchemaType } from "mongoose";

/**
 * Raw authentication events from the Hikvision terminal, written by hik-agent.
 * Read-only here — the dashboard never writes punches.
 *
 * `punchedAt` is a true instant (it carries the device's +05:45 offset), unlike
 * AttendanceLog.timestamp which stores local wall clock in UTC fields. The
 * punches API converts between the two so the shared date helpers still work.
 */
const punchSchema = new Schema(
  {
    deviceId: { type: String, required: true },
    serialNo: { type: Number, required: true },
    employeeNo: { type: String, default: null },
    punchedAt: { type: Date, required: true },
    major: { type: Number, required: true },
    minor: { type: Number, required: true },
    raw: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

punchSchema.index({ deviceId: 1, serialNo: 1 }, { unique: true });
punchSchema.index({ employeeNo: 1, punchedAt: -1 });
punchSchema.index({ punchedAt: -1 });

export type IPunch = InferSchemaType<typeof punchSchema>;

export const Punch = models.Punch ?? model("Punch", punchSchema);
