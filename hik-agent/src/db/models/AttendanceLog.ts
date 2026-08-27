import mongoose, { type InferSchemaType, type Model } from "mongoose";

const { Schema, model, models } = mongoose;

/**
 * Mirror of attendance-viewer/models/AttendanceLog.ts. Kept identical on
 * purpose — the dashboard owns this shape, the agent only projects into it.
 *
 * NOTE ON TIME: the dashboard renders `timestamp` with getUTCHours() and
 * filters days as `YYYY-MM-DDT00:00:00.000Z`, i.e. it stores local wall clock
 * in UTC fields. Rows written here follow that convention so the existing
 * pages read correctly. `Punch.punchedAt` remains a true instant.
 */
const attendanceLogSchema = new Schema(
  {
    userId: { type: String, required: true },
    timestamp: { type: Date, required: true },
    status: { type: String, enum: ["CheckIn", "CheckOut"], required: true },
    deviceId: { type: String, required: true },
  },
  { timestamps: true }
);

attendanceLogSchema.index({ userId: 1, timestamp: 1, deviceId: 1 }, { unique: true });
attendanceLogSchema.index({ userId: 1, timestamp: -1 });
attendanceLogSchema.index({ timestamp: -1 });

export type IAttendanceLog = InferSchemaType<typeof attendanceLogSchema>;

export const AttendanceLog: Model<IAttendanceLog> =
  (models.AttendanceLog as Model<IAttendanceLog> | undefined) ??
  model<IAttendanceLog>("AttendanceLog", attendanceLogSchema);
