import { Schema, model, models, type InferSchemaType } from "mongoose";

const attendanceLogSchema = new Schema(
  {
    userId: { type: String, required: true },
    timestamp: { type: Date, required: true },
    status: { type: String, enum: ["CheckIn", "CheckOut"], required: true },
    deviceId: { type: String, required: true },
  },
  { timestamps: true }
);

attendanceLogSchema.index(
  { userId: 1, timestamp: 1, deviceId: 1 },
  { unique: true }
);

// Supports "staff-wise" queries and general recent-first pagination at scale.
attendanceLogSchema.index({ userId: 1, timestamp: -1 });
attendanceLogSchema.index({ timestamp: -1 });

export type IAttendanceLog = InferSchemaType<typeof attendanceLogSchema>;
export type AttendanceStatus = IAttendanceLog["status"];

export const AttendanceLog =
  models.AttendanceLog ?? model("AttendanceLog", attendanceLogSchema);
