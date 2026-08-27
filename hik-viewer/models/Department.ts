import { Schema, model, models, type InferSchemaType } from "mongoose";

const departmentSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    code: { type: String, required: true, unique: true },
    description: { type: String },
    managerId: { type: Schema.Types.ObjectId, ref: "Staff" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export type IDepartment = InferSchemaType<typeof departmentSchema>;

export const Department = models.Department ?? model("Department", departmentSchema);