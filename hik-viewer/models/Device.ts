import { Schema, model, models, type InferSchemaType } from "mongoose";

/**
 * One row per terminal, written by hik-agent. Read-only here.
 *
 * The dashboard needs it for two things: showing whether ingestion is alive,
 * and knowing which `deviceId`s are Hikvision — the `attendancelogs`
 * collection still holds rows from the retired ZKTeco terminal, and those must
 * never be counted in a Hikvision report.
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

export const Device = models.Device ?? model("Device", deviceSchema);
