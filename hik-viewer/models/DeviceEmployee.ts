import { Schema, model, models, type InferSchemaType } from "mongoose";

/**
 * Roster mirror maintained by hik-agent from the terminal itself. Used here
 * only as a name fallback, so the punches page is readable before anyone has
 * been imported into Staff.
 */
const deviceEmployeeSchema = new Schema(
  {
    employeeNo: { type: String, required: true, unique: true },
    name: { type: String },
    userType: { type: String },
    validBeginTime: { type: String },
    validEndTime: { type: String },
    validEnabled: { type: Boolean },
    active: { type: Boolean, default: true },
    lastSyncedAt: { type: Date },
    raw: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

export type IDeviceEmployee = InferSchemaType<typeof deviceEmployeeSchema>;

export const DeviceEmployee =
  models.DeviceEmployee ?? model("DeviceEmployee", deviceEmployeeSchema);
