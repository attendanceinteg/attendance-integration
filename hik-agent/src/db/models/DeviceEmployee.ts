// mongoose is CJS: under this package's ESM ("type": "module") the named
// value exports do not resolve at runtime, so destructure the default.
import mongoose, { type InferSchemaType, type Model } from "mongoose";

const { Schema, model, models } = mongoose;

/**
 * Mirror of the roster actually enrolled on the terminal.
 *
 * Kept separate from the dashboard's `User` collection on purpose: this is
 * device truth, reconciled on a schedule, and the poller must never overwrite
 * curated HR fields (department, position, join date). The dashboard joins the
 * two on `employeeNo` === `User.biometricId`.
 */
const deviceEmployeeSchema = new Schema(
  {
    employeeNo: { type: String, required: true, unique: true },
    name: { type: String },
    userType: { type: String },

    validBeginTime: { type: String },
    validEndTime: { type: String },
    validEnabled: { type: Boolean },

    /** False once the record disappears from the device roster. */
    active: { type: Boolean, default: true },
    lastSyncedAt: { type: Date },

    raw: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

export type IDeviceEmployee = InferSchemaType<typeof deviceEmployeeSchema>;

export const DeviceEmployee: Model<IDeviceEmployee> =
  (models.DeviceEmployee as Model<IDeviceEmployee> | undefined) ?? model<IDeviceEmployee>("DeviceEmployee", deviceEmployeeSchema);
