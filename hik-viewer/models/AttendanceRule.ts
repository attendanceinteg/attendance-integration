import { Schema, model, models, type InferSchemaType } from "mongoose";

const attendanceRuleSchema = new Schema(
  {
    department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
    checkInEarlyMinutes: { type: Number, default: 0 },
    checkInLateMinutes: { type: Number, default: 0 },
    checkOutEarlyMinutes: { type: Number, default: 0 },
    checkOutLateMinutes: { type: Number, default: 0 },
    gracePeriodMinutes: { type: Number, default: 0 },
    workHoursPerDay: { type: Number, default: 8 },
    workDays: [{ type: Number, min: 0, max: 6 }],
    shiftStartTime: { type: String },
    shiftEndTime: { type: String },
    isActive: { type: Boolean, default: true },
    effectiveFrom: { type: Date },
    effectiveTo: { type: Date },
  },
  { timestamps: true }
);

attendanceRuleSchema.index({ department: 1, isActive: 1 });

export type IAttendanceRule = InferSchemaType<typeof attendanceRuleSchema>;

export const AttendanceRule = models.AttendanceRule ?? model("AttendanceRule", attendanceRuleSchema);