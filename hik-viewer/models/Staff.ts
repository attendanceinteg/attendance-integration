import { Schema, model, models, type InferSchemaType } from "mongoose";

/**
 * The HR record for one person, keyed on the employee number enrolled on the
 * terminal.
 *
 * `employeeNo` is not a local invention: it is the `employeeNo` of the device's
 * own UserInfo record, the `FPID` of their enrolled face, the
 * `employeeNoString` on every event they generate, and therefore the only
 * thing that joins a punch to a human. Assign it here and push it to the
 * device — never let the terminal auto-number, or the two sides drift apart
 * with no way to reconcile them.
 *
 * Deliberately a separate collection from the old ZKTeco `users`: that one is
 * keyed on a ZKTeco-issued numeric id which has no relationship to a Hikvision
 * employee number, and mixing them would silently mis-attribute attendance.
 */
const staffSchema = new Schema(
  {
    fullname: { type: String, required: true },
    employeeNo: { type: String, required: true, unique: true, trim: true },

    email: { type: String },
    phone: { type: String },
    address: { type: String },
    department: { type: Schema.Types.ObjectId, ref: "Department" },
    position: { type: String },
    joinDate: { type: Date },

    isBlacklisted: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    blacklistReason: { type: String },
  },
  { timestamps: true, collection: "staff" }
);

staffSchema.index({ fullname: 1 });
staffSchema.index({ department: 1, isActive: 1 });

export type IStaff = InferSchemaType<typeof staffSchema>;

export const Staff = models.Staff ?? model("Staff", staffSchema);
