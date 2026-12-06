const mongoose = require("mongoose");
const { Schema } = mongoose;
const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, unique: true },
    email: { type: String, lowercase: true, trim: true },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ["admin", "coordinator"],
      default: "coordinator",
    },
    shift: { type: String, enum: ["First", "Second", "Third"] },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
const studentSchema = new Schema(
  {
    studentId: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, index: true },
    email: { type: String, lowercase: true, trim: true },
    address: String,
    note: { type: String, trim: true, maxlength: 500 },
    hall: { type: String, enum: ["A", "B"], required: true },
    seat: { type: String, required: true },
    status: { type: String, enum: ["active", "left"], default: "active" },
    joinedAt: { type: Date, default: Date.now },
    membershipStart: Date,
    membershipEnd: Date,
    depositBalance: { type: Number, default: 0 },
    convertedFromEnquiry: { type: Schema.Types.ObjectId, ref: "Enquiry" },
  },
  { timestamps: true },
);
const seatSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    hall: { type: String, enum: ["A", "B"], required: true },
    status: {
      type: String,
      enum: ["vacant", "reserved", "occupied"],
      default: "vacant",
    },
    student: { type: Schema.Types.ObjectId, ref: "Student" },
    reservation: { type: Schema.Types.ObjectId, ref: "Reservation" },
    reservedUntil: Date,
  },
  { timestamps: true },
);
const paymentSchema = new Schema(
  {
    receiptNumber: { type: String, required: true, unique: true },
    student: { type: Schema.Types.ObjectId, ref: "Student" },
    reservation: { type: Schema.Types.ObjectId, ref: "Reservation" },
    type: {
      type: String,
      enum: ["membership", "deposit", "advance", "other", "refund"],
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, enum: ["Cash", "UPI"], required: true },
    transactionId: String,
    receivedBy: { type: Schema.Types.ObjectId, ref: "User" },
    deliveryStatus: {
      type: String,
      enum: ["Pending", "Sent", "Failed"],
      default: "Pending",
    },
    idempotencyKey: { type: String, unique: true, sparse: true },
    hall: String,
    seat: String,
    remarks: String,
  },
  { timestamps: true },
);
const activitySchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    action: { type: String, required: true },
    description: { type: String, required: true },
    student: { type: Schema.Types.ObjectId, ref: "Student" },
    transaction: { type: Schema.Types.ObjectId, ref: "Payment" },
    previous: Schema.Types.Mixed,
    next: Schema.Types.Mixed,
  },
  { timestamps: true },
);
const enquirySchema = new Schema(
  {
    name: { type: String, required: true },
    mobile: { type: String, required: true },
    email: String,
    hall: { type: String, enum: ["A", "B"] },
    preferredSeat: String,
    followUpAt: Date,
    notes: String,
    status: {
      type: String,
      enum: ["New", "Follow-up", "Converted", "Not Interested"],
      default: "New",
    },
    convertedStudent: { type: Schema.Types.ObjectId, ref: "Student" },
    convertedAt: Date,
  },
  { timestamps: true },
);
const membershipSchema = new Schema(
  {
    student: { type: Schema.Types.ObjectId, ref: "Student", required: true },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    fee: { type: Number, required: true, min: 0 },
    payment: { type: Schema.Types.ObjectId, ref: "Payment" },
    operationKey: { type: String, unique: true, sparse: true },
    status: {
      type: String,
      enum: ["active", "expired", "cancelled"],
      default: "active",
    },
    cancelledAt: Date,
    cancellationReason: String,
  },
  { timestamps: true },
);
const reservationSchema = new Schema(
  {
    student: { type: Schema.Types.ObjectId, ref: "Student" },
    convertedStudent: { type: Schema.Types.ObjectId, ref: "Student" },
    payment: { type: Schema.Types.ObjectId, ref: "Payment" },
    idempotencyKey: { type: String, unique: true, sparse: true },
    name: { type: String, required: true },
    mobile: String,
    email: String,
    hall: { type: String, enum: ["A", "B"], required: true },
    seat: { type: String, required: true },
    advance: { type: Number, required: true, min: 0 },
    expiresAt: Date,
    deletedAt: Date,
    status: {
      type: String,
      enum: ["reserved", "converted", "expired", "cancelled"],
      default: "reserved",
    },
  },
  { timestamps: true },
);
const settingsSchema = new Schema(
  {
    key: { type: String, unique: true, default: "library" },
    libraryName: { type: String, default: "StudySpace Library" },
    contactEmail: String,
    contactPhone: String,
    hallAFee: { type: Number, default: 0 },
    hallBFee: { type: Number, default: 0 },
    securityDeposit: { type: Number, default: 0 },
    reservationExpiryDays: { type: Number, default: 1 },
    receiptPrefix: { type: String, default: "SS" },
  },
  { timestamps: true },
);
const receiptCounterSchema = new Schema(
  {
    dateKey: { type: String, required: true, unique: true },
    sequence: { type: Number, required: true, default: 0 },
  },
  { timestamps: true },
);
const studentCounterSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    sequence: { type: Number, required: true, default: 0 },
  },
  { timestamps: true },
);
const driveCredentialSchema = new Schema(
  {
    key: { type: String, unique: true, default: "primary" },
    refreshToken: { type: String, required: true },
    accountEmail: String,
    rootFolderId: String,
    folders: { type: Schema.Types.Mixed, default: {} },
    connectedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);
const driveFileSchema = new Schema(
  {
    payment: { type: Schema.Types.ObjectId, ref: "Payment" },
    category: {
      type: String,
      enum: [
        "payment_receipts",
        "refund_receipts",
        "monthly_reports",
        "database_backups",
      ],
      required: true,
    },
    fileId: String,
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true, default: "application/pdf" },
    uploadedAt: Date,
    uploadKey: { type: String, required: true, unique: true },
    status: { type: String, enum: ["uploaded", "failed"], default: "uploaded" },
    lastError: String,
  },
  { timestamps: true },
);
studentSchema.index({ createdAt: -1 });
studentSchema.index({ status: 1, membershipEnd: 1 });
paymentSchema.index({ createdAt: -1 });
paymentSchema.index({ student: 1, createdAt: -1 });
reservationSchema.index({ status: 1, expiresAt: 1 });
reservationSchema.index({ createdAt: -1 });
activitySchema.index({ user: 1, createdAt: -1 });
activitySchema.index({ createdAt: -1 });
enquirySchema.index({ createdAt: -1 });
membershipSchema.index({ student: 1, start: -1 });
membershipSchema.index({ createdAt: -1 });
module.exports = {
  User: mongoose.model("User", userSchema),
  Student: mongoose.model("Student", studentSchema),
  Seat: mongoose.model("Seat", seatSchema),
  Payment: mongoose.model("Payment", paymentSchema),
  Activity: mongoose.model("Activity", activitySchema),
  Enquiry: mongoose.model("Enquiry", enquirySchema),
  Membership: mongoose.model("Membership", membershipSchema),
  Reservation: mongoose.model("Reservation", reservationSchema),
  Settings: mongoose.model("Settings", settingsSchema),
  ReceiptCounter: mongoose.model("ReceiptCounter", receiptCounterSchema),
  StudentCounter: mongoose.model("StudentCounter", studentCounterSchema),
  DriveCredential: mongoose.model("DriveCredential", driveCredentialSchema),
  DriveFile: mongoose.model("DriveFile", driveFileSchema),
};
