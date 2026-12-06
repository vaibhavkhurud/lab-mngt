require("dotenv").config();
const express = require("express"),
  mongoose = require("mongoose"),
  cors = require("cors"),
  helmet = require("helmet"),
  rateLimit = require("express-rate-limit"),
  bcrypt = require("bcryptjs"),
  jwt = require("jsonwebtoken"),
  PDFDocument = require("pdfkit");
const M = require("./models");
const Drive = require("./drive");
const allowedOrigins = String(
  process.env.CLIENT_ORIGIN || "http://localhost:5173",
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const app = express();
app.set("trust proxy", 1);
app.use(helmet());
app.use(
  cors({
    origin: (origin, cb) =>
      !origin || allowedOrigins.includes(origin)
        ? cb(null, true)
        : cb(new Error("Not allowed by CORS")),
  }),
);
app.use(express.json({ limit: "200kb" }));
const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many sign-in attempts. Please wait 15 minutes and try again.",
  },
});
function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/, "");
    const claims = jwt.verify(token, process.env.JWT_SECRET);
    M.User.findById(claims.id)
      .select("active role name username")
      .then((user) => {
        if (!user || !user.active)
          return res
            .status(401)
            .json({
              error:
                "Your account is inactive. Sign in with an active account.",
            });
        req.user = {
          ...claims,
          role: user.role,
          name: user.name,
          username: user.username,
          isMaster: user.username === "info@sarvontech.in",
        };
        next();
      })
      .catch(() => res.status(401).json({ error: "Sign in to continue." }));
  } catch {
    return res.status(401).json({ error: "Sign in to continue." });
  }
}
function allow(...roles) {
  return (req, res, next) =>
    roles.includes(req.user.role)
      ? next()
      : res
          .status(403)
          .json({ error: "You do not have permission to do that." });
}
function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
async function log(req, action, description, student, transaction, session) {
  if (req.user?.isMaster) return;
  const row = new M.Activity({
    user: req.user.id,
    action,
    description,
    student,
    transaction,
  });
  await row.save(session ? { session } : undefined);
}
function addCalendarMonth(value) {
  const start = new Date(value),
    day = start.getDate();
  start.setDate(1);
  start.setMonth(start.getMonth() + 1);
  const last = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  start.setDate(Math.min(day, last));
  return start;
}
function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
function validMethod(method, transactionId) {
  if (!["Cash", "UPI"].includes(method)) return false;
  return method !== "UPI" || Boolean(String(transactionId || "").trim());
}
async function nextReceiptNumber(date = new Date()) {
  const timeZone = "Asia/Kolkata";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map(({ type, value }) => [type, value]),
  );
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  let counter;
  try {
    counter = await M.ReceiptCounter.findOneAndUpdate(
      { dateKey },
      { $inc: { sequence: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    counter = await M.ReceiptCounter.findOneAndUpdate(
      { dateKey },
      { $inc: { sequence: 1 } },
      { new: true },
    );
  }
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
  })
    .format(date)
    .toUpperCase();
  return `${month}-${parts.day}-${String(counter.sequence).padStart(2, "0")}`;
}
async function nextStudentId() {
  let counter;
  try {
    counter = await M.StudentCounter.findOneAndUpdate(
      { key: "student_ids" },
      { $inc: { sequence: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    counter = await M.StudentCounter.findOneAndUpdate(
      { key: "student_ids" },
      { $inc: { sequence: 1 } },
      { new: true },
    );
  }
  return `DA${String(counter.sequence).padStart(2, "0")}`;
}
async function createAdmission(
  req,
  body,
  { reservation = null, enquiry = null } = {},
) {
  if (enquiry?.convertedStudent) {
    const previous = await M.Student.findById(enquiry.convertedStudent);
    if (previous)
      return {
        student: previous,
        payments: await M.Payment.find({ student: previous._id }).sort({
          createdAt: 1,
        }),
      };
  }
  if (reservation?.convertedStudent) {
    const previous = await M.Student.findById(reservation.convertedStudent);
    if (previous)
      return {
        student: previous,
        payments: await M.Payment.find({ student: previous._id }).sort({
          createdAt: 1,
        }),
      };
  }
  const requestKey = operationKey(req);
  if (requestKey) {
    const existing = await M.Student.findOne({ idempotencyKey: requestKey });
    if (existing) {
      if (existing.status !== "active")
        throw httpError(
          409,
          "This admission attempt did not complete; ask an admin to review its preserved records.",
        );
      return {
        student: existing,
        payments: await M.Payment.find({ student: existing._id }).sort({
          createdAt: 1,
        }),
        replayed: true,
      };
    }
  }
  const {
    name = reservation?.name,
    mobile = reservation?.mobile,
    email = reservation?.email,
    hall = reservation?.hall,
    seat = reservation?.seat,
    method,
    upiId,
    advance = 0,
    note = "",
  } = body;
  const cleanNote = String(note || "")
    .trim()
    .slice(0, 500);
  const config = await M.Settings.findOne();
  const defaultFee =
      Number(hall === "A" ? config?.hallAFee : config?.hallBFee) || 0,
    defaultDeposit = Number(config?.securityDeposit) || 0;
  let monthlyFee =
      body.monthlyFee !== undefined && body.monthlyFee !== ""
        ? Number(body.monthlyFee)
        : defaultFee,
    deposit =
      body.deposit !== undefined && body.deposit !== ""
        ? Number(body.deposit)
        : defaultDeposit;
  if (
    !String(name || "").trim() ||
    !/^\d{10}$/.test(String(mobile || "")) ||
    !["A", "B"].includes(hall) ||
    !validMethod(method, upiId) ||
    ![monthlyFee, deposit, Number(advance || 0)].every(
      (n) => Number.isFinite(n) && n >= 0,
    )
  )
    throw httpError(400, "Check the required student and payment details.");
  if (reservation) {
    if (
      reservation.status !== "reserved" ||
      (reservation.expiresAt && reservation.expiresAt <= new Date())
    )
      throw httpError(
        409,
        "This reservation has expired or is no longer active.",
      );
  }
  if (await M.Student.exists({ mobile, status: "active" }))
    throw httpError(
      409,
      "A student with this mobile number is already active.",
    );
  const studentId = await nextStudentId();
  const start = new Date(),
    end = addCalendarMonth(start);
  const student = await M.Student.create({
    studentId,
    idempotencyKey: requestKey || undefined,
    name: String(name).trim(),
    mobile,
    email,
    note: cleanNote || undefined,
    hall,
    seat,
    status: "active",
    membershipStart: start,
    membershipEnd: end,
    depositBalance: deposit,
    convertedFromEnquiry: enquiry?._id,
  });
  let claimed;
  try {
    claimed = await M.Seat.findOneAndUpdate(
      reservation
        ? {
            number: seat,
            hall,
            status: "reserved",
            reservation: reservation._id,
          }
        : { number: seat, hall, status: "vacant" },
      {
        $set: { status: "occupied", student: student._id },
        $unset: { reservation: 1, reservedUntil: 1 },
      },
      { new: true },
    );
  } catch (error) {
    await M.Student.deleteOne({ _id: student._id });
    throw error;
  }
  if (!claimed) {
    await M.Student.deleteOne({ _id: student._id });
    throw httpError(409, "Seat is no longer available. Choose another seat.");
  }
  const paymentRows = [];
  try {
    if (reservation?.payment) {
      const prior = await M.Payment.findById(reservation.payment);
      if (prior) {
        prior.student = student._id;
        prior.hall = hall;
        prior.seat = seat;
        await prior.save();
        paymentRows.push(prior);
      }
    }
    for (const [type, amount] of [
      ["membership", monthlyFee],
      ["deposit", deposit],
      ...(reservation ? [] : [["advance", advance]]),
    ])
      if (Number(amount) > 0) {
        const receiptNumber = await nextReceiptNumber();
        const payment = await M.Payment.create({
          receiptNumber,
          student: student._id,
          type,
          amount: Number(amount),
          method,
          transactionId: method === "UPI" ? upiId : undefined,
          receivedBy: req.user.id,
          hall,
          seat,
          remarks: cleanNote || undefined,
        });
        paymentRows.push(payment);
        if (type === "membership")
          await M.Membership.create({
            student: student._id,
            start,
            end,
            fee: Number(amount),
            payment: payment._id,
          });
      }
  } catch (error) {
    await M.Seat.findOneAndUpdate(
      { number: seat, status: "occupied", student: student._id },
      { $set: { status: "vacant" }, $unset: { student: 1 } },
    );
    await M.Student.updateOne(
      { _id: student._id },
      { $set: { status: "left" } },
    );
    try {
      await log(
        req,
        "admission_incomplete",
        `Admission for ${student.name} could not finish; seat released and recorded payments preserved for review.`,
        student._id,
        paymentRows[0]?._id,
      );
    } catch (logError) {
      console.error("Could not record incomplete admission:", logError.message);
    }
    throw httpError(
      500,
      "Admission did not finish. The seat was released and any recorded payments were preserved for admin review.",
    );
  }
  if (reservation) {
    reservation.status = "converted";
    reservation.convertedStudent = student._id;
    reservation.student = student._id;
    await reservation.save();
  }
  if (enquiry) {
    enquiry.status = "Converted";
    enquiry.convertedStudent = student._id;
    enquiry.convertedAt = new Date();
    await enquiry.save();
  }
  try {
    await log(
      req,
      reservation
        ? "reservation_conversion"
        : enquiry
          ? "enquiry_conversion"
          : "admission",
      `${req.user.name} admitted ${student.name} to seat ${seat}.`,
      student._id,
      paymentRows[0]?._id,
    );
  } catch (error) {
    console.error(
      "Admission succeeded but activity logging failed:",
      error.message,
    );
  }
  let emailStatus = "skipped_no_email";
  if (student.email && paymentRows[0]) {
    if (!process.env.BREVO_API_KEY || !process.env.BREVO_FROM_EMAIL) {
      emailStatus = "skipped_not_configured";
    } else {
      try {
        const primary = await M.Payment.findById(paymentRows[0]._id)
          .populate("student")
          .populate("receivedBy", "name");
        await sendReceiptEmail(primary, req.user.name, {
          isAdmission: true,
          payments: paymentRows,
        });
        emailStatus = "sent";
      } catch (err) {
        console.error("Auto admission receipt email failed:", err.message);
        emailStatus = "failed";
      }
    }
  }
  return { student, payments: paymentRows, emailStatus };
}
function operationKey(req) {
  return String(
    req.get("Idempotency-Key") || req.body.idempotencyKey || "",
  ).trim();
}
async function expireReservations() {
  const expired = await M.Reservation.find({
    status: "reserved",
    expiresAt: { $lte: new Date() },
  });
  for (const r of expired) {
    await M.Seat.findOneAndUpdate(
      { number: r.seat, hall: r.hall, status: "reserved", reservation: r._id },
      {
        $set: { status: "vacant" },
        $unset: { reservation: 1, reservedUntil: 1 },
      },
    );
    await M.Reservation.updateOne(
      { _id: r._id, status: "reserved" },
      { $set: { status: "expired" } },
    );
  }
}
async function moveStudentSeat(student, hall, seat) {
  if (student.hall === hall && student.seat === seat) return null;
  const occupied = await M.Seat.findOneAndUpdate(
    { number: seat, hall, status: "vacant" },
    { $set: { status: "occupied", student: student._id } },
    { new: true },
  );
  if (!occupied) throw httpError(409, "The selected seat is no longer vacant.");
  const previous = { hall: student.hall, seat: student.seat };
  const released = await M.Seat.findOneAndUpdate(
    {
      number: student.seat,
      hall: student.hall,
      status: "occupied",
      student: student._id,
    },
    { $set: { status: "vacant" }, $unset: { student: 1 } },
    { new: true },
  );
  if (!released) {
    await M.Seat.findOneAndUpdate(
      { number: seat, hall, status: "occupied", student: student._id },
      { $set: { status: "vacant" }, $unset: { student: 1 } },
    );
    throw httpError(
      409,
      "Could not safely release the previous seat. Refresh and try again.",
    );
  }
  student.hall = hall;
  student.seat = seat;
  try {
    await student.save();
  } catch (error) {
    await M.Seat.findOneAndUpdate(
      { number: seat, hall, status: "occupied", student: student._id },
      { $set: { status: "vacant" }, $unset: { student: 1 } },
    );
    await M.Seat.findOneAndUpdate(
      { number: previous.seat, hall: previous.hall, status: "vacant" },
      { $set: { status: "occupied", student: student._id } },
    );
    throw error;
  }
  return previous;
}
app.get("/api/health", (req, res) => res.json({ status: "ok" }));
app.get("/api/wakeup", async (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  if (ready) {
    try {
      await mongoose.connection.db.admin().ping();
    } catch {}
  }
  res.json({
    status: "ok",
    db: ready ? "connected" : "connecting",
    uptime: Math.round(process.uptime()),
  });
});
app.get(
  "/api/admin/drive/status",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const c = await M.DriveCredential.findOne({ key: "primary" }).select(
      "accountEmail rootFolderId connectedAt",
    );
    res.json({
      connected: !!c,
      email: c?.accountEmail,
      rootFolderId: c?.rootFolderId,
      connectedAt: c?.connectedAt,
    });
  }),
);
app.delete(
  "/api/admin/drive/account",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    await M.DriveCredential.deleteOne({ key: "primary" });
    res.json({ connected: false });
  }),
);
app.get(
  "/api/admin/drive/connect-url",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const state = jwt.sign(
      {
        id: req.user.id,
        role: req.user.role,
        nonce: require("crypto").randomBytes(16).toString("hex"),
      },
      process.env.JWT_SECRET,
      { expiresIn: "10m" },
    );
    res.json({ url: Drive.getConsentUrl(state) });
  }),
);
app.get(
  "/api/admin/drive/connect",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const state = jwt.sign(
      {
        id: req.user.id,
        role: req.user.role,
        nonce: require("crypto").randomBytes(16).toString("hex"),
      },
      process.env.JWT_SECRET,
      { expiresIn: "10m" },
    );
    res.redirect(Drive.getConsentUrl(state));
  }),
);
app.get("/api/admin/drive/callback", async (req, res) => {
  try {
    const state = jwt.verify(req.query.state, process.env.JWT_SECRET);
    if (state.role !== "admin")
      return res.status(403).send("Admin access is required.");
    if (req.query.error)
      return res.status(400).send("Google Drive connection was cancelled.");
    await Drive.exchangeCode(req.query.code);
    res.redirect(
      `${process.env.CLIENT_ORIGIN || "http://localhost:5173"}/?drive=connected`,
    );
  } catch (error) {
    console.error("Drive OAuth callback failed:", error.message);
    res
      .status(400)
      .send(
        "Google Drive could not be connected. Check OAuth configuration and try again.",
      );
  }
});
app.get(
  "/api/admin/drive/files",
  auth,
  allow("admin"),
  wrap(async (req, res) =>
    res.json(
      await M.DriveFile.find()
        .sort({ uploadedAt: -1 })
        .limit(200)
        .select("-lastError")
        .lean(),
    ),
  ),
);
app.get(
  "/api/admin/drive/files/:id",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const f = await M.DriveFile.findById(req.params.id);
    if (!f || f.status !== "uploaded" || !f.fileId)
      return res.status(404).json({ error: "Stored file not found." });
    const upstream = await Drive.getFileStream(f.fileId);
    res.setHeader("Content-Type", f.mimeType);
    res.setHeader(
      "Content-Disposition",
      `${req.query.download === "1" ? "attachment" : "inline"}; filename="${encodeURIComponent(f.fileName)}"`,
    );
    upstream.data.pipe(res);
  }),
);
app.post(
  "/api/admin/drive/files/:id/retry",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const f = await M.DriveFile.findById(req.params.id);
    if (!f) return res.status(404).json({ error: "File record not found." });
    if (f.category === "payment_receipts" || f.category === "refund_receipts") {
      const p = await M.Payment.findById(f.payment).populate("student");
      if (!p)
        return res
          .status(404)
          .json({ error: "Related payment was not found." });
      const b = await makeReceipt(p, req.user.name);
      const saved = await Drive.upload({
        category: f.category,
        fileName: f.fileName,
        mimeType: f.mimeType,
        buffer: b,
        uploadKey: f.uploadKey,
        payment: p._id,
      });
      return res.json(saved);
    }
    res
      .status(400)
      .json({
        error:
          "This file category needs a new report or backup export before retry.",
      });
  }),
);
app.post(
  "/api/admin/drive/monthly-report",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const month = String(
      req.body.month || new Date().toISOString().slice(0, 7),
    );
    if (!/^\d{4}-\d{2}$/.test(month))
      return res.status(400).json({ error: "Month must use YYYY-MM format." });
    const from = new Date(`${month}-01T00:00:00Z`),
      to = new Date(from);
    to.setMonth(to.getMonth() + 1);
    const rows = await M.Payment.aggregate([
      { $match: { createdAt: { $gte: from, $lt: to } } },
      {
        $group: {
          _id: "$type",
          count: { $sum: 1 },
          total: { $sum: "$amount" },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    const doc = new PDFDocument({ margin: 48 }),
      chunks = [];
    doc.on("data", (x) => chunks.push(x));
    const done = new Promise((resolve) =>
      doc.on("end", () => resolve(Buffer.concat(chunks))),
    );
    doc
      .fontSize(20)
      .fillColor("#185c44")
      .text((await M.Settings.findOne())?.libraryName || "StudySpace Library")
      .fillColor("#222")
      .moveDown()
      .fontSize(15)
      .text(`Monthly report · ${month}`)
      .moveDown();
    for (const row of rows)
      doc
        .fontSize(11)
        .text(
          `${row._id}: ${row.count} transactions · INR ${row.total.toLocaleString("en-IN")}`,
        );
    doc.end();
    const buffer = await done;
    const f = await Drive.upload({
      category: "monthly_reports",
      fileName: `monthly-report-${month}.pdf`,
      buffer,
      uploadKey: `monthly-report:${month}`,
    });
    res.status(201).json(f);
  }),
);
function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function spreadsheetCell(value, reference, header = false) {
  const style = header ? ' s="1"' : "";
  if (typeof value === "number" && Number.isFinite(value))
    return `<c r="${reference}"${style}><v>${value}</v></c>`;
  const text = value instanceof Date ? value.toISOString() : String(value ?? "");
  return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
}
function spreadsheetColumn(index) {
  let name = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26))
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}
function spreadsheetSheets(name, headers, rows) {
  const pageSize = 50000;
  const chunks = [];
  for (let start = 0; start < rows.length || start === 0; start += pageSize) {
    const page = rows.slice(start, start + pageSize);
    const sheetName = chunks.length ? `${name} ${chunks.length + 1}` : name;
    const xmlRows = [headers, ...page].map((row, rowIndex) =>
      `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => spreadsheetCell(
        value,
        `${spreadsheetColumn(columnIndex)}${rowIndex + 1}`,
        rowIndex === 0,
      )).join("")}</row>`,
    ).join("");
    chunks.push({
      name: sheetName,
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${xmlRows}</sheetData><autoFilter ref="A1:${spreadsheetColumn(headers.length - 1)}${page.length + 1}"/></worksheet>`,
    });
    if (!rows.length) break;
  }
  return chunks;
}
function zipStore(entries) {
  const zlib = require("zlib");
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buffer) => {
    let crc = 0xffffffff;
    for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const fileName = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    localParts.push(local, fileName, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, fileName);
    offset += local.length + fileName.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}
function makeXlsx(sheets) {
  const rels = sheets.map((_, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join("");
  const workbookSheets = sheets.map((sheet, index) =>
    `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
  ).join("");
  const contentTypes = [
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
    `<Default Extension="xml" ContentType="application/xml"/>`,
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`,
    ...sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
  ].join("");
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF185C44"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${contentTypes}</Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", styles],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, sheet.xml]),
  ];
  return zipStore(files);
}
app.get(
  "/api/admin/export",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const { from: fromValue, to: toValue } = req.query;
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(String(fromValue || "")) || !datePattern.test(String(toValue || "")))
      return res.status(400).json({ error: "Choose both a valid from and to date." });
    const from = new Date(`${fromValue}T00:00:00.000+05:30`);
    const toStart = new Date(`${toValue}T00:00:00.000+05:30`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(toStart.getTime()) || from > toStart)
      return res.status(400).json({ error: "Choose a valid date range." });
    const to = new Date(toStart.getTime() + 24 * 60 * 60 * 1000 - 1);
    const dateFilter = { $gte: from, $lte: to };
    const [students, seats, payments] = await Promise.all([
      M.Student.find({ createdAt: dateFilter }).sort({ createdAt: 1 }).lean(),
      M.Seat.find()
        .populate("student", "studentId name mobile")
        .populate("reservation", "name mobile expiresAt")
        .sort({ hall: 1, number: 1 })
        .lean(),
      M.Payment.find({ createdAt: dateFilter })
        .populate("student", "studentId name mobile")
        .populate("reservation", "name mobile")
        .populate("receivedBy", "name")
        .sort({ createdAt: 1 })
        .lean(),
    ]);
    const sheets = [
      ...spreadsheetSheets("Students", [
        "Student ID", "Full name", "Mobile", "Email", "Address", "Note",
        "Hall", "Seat", "Status", "Joined at", "Membership start",
        "Membership end", "Security deposit balance",
      ], students.map((s) => [
        s.studentId, s.name, s.mobile, s.email, s.address, s.note, s.hall,
        s.seat, s.status, s.joinedAt, s.membershipStart, s.membershipEnd,
        Number(s.depositBalance || 0),
      ])),
      ...spreadsheetSheets("Seat Matrix", [
        "Seat", "Hall", "Status", "Student ID", "Student name",
        "Student mobile", "Reservation name", "Reservation mobile",
        "Reserved until",
      ], seats.map((s) => [
        s.number, s.hall, s.status, s.student?.studentId, s.student?.name,
        s.student?.mobile, s.reservation?.name, s.reservation?.mobile,
        s.reservedUntil,
      ])),
      ...spreadsheetSheets("Payments", [
        "Receipt ID", "Payment date", "Student ID", "Student name",
        "Mobile", "Hall", "Seat", "Type", "Amount", "Method",
        "Transaction reference", "Received by", "Delivery status", "Remarks",
      ], payments.map((p) => [
        p.receiptNumber, p.createdAt, p.student?.studentId,
        p.student?.name || p.reservation?.name, p.student?.mobile || p.reservation?.mobile,
        p.hall, p.seat, p.type, Number(p.amount || 0), p.method,
        p.transactionId, p.receivedBy?.name, p.deliveryStatus, p.remarks,
      ])),
    ];
    const workbook = makeXlsx(sheets);
    const filename = `study-library-export_${fromValue}_${toValue}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(workbook);
  }),
);
app.post(
  "/api/admin/students/import",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    if (!req.user.isMaster)
      return res.status(403).json({ error: "Only the master account can import students." });
    const rows = req.body?.students;
    if (!Array.isArray(rows) || !rows.length)
      return res.status(400).json({ error: "Upload a CSV with student rows." });
    if (rows.length > 500)
      return res.status(400).json({ error: "Import up to 500 students per file." });
    const imported = [], errors = [], seenMobiles = new Set();
    const parseDate = (value) => {
      if (!value) return null;
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
      if (!match) return undefined;
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      return date.getFullYear() === Number(match[1]) &&
        date.getMonth() === Number(match[2]) - 1 &&
        date.getDate() === Number(match[3]) ? date : undefined;
    };
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index] || {};
      const rowNumber = index + 2;
      const name = String(row.name || "").trim();
      const mobile = String(row.mobile || "").trim();
      const hall = String(row.hall || "").trim().toUpperCase();
      const seat = String(row.seat || "").trim().toUpperCase();
      const email = String(row.email || "").trim().toLowerCase();
      const address = String(row.address || "").trim();
      const note = String(row.note || "").trim();
      const depositBalance = row.depositBalance === "" || row.depositBalance == null
        ? 0 : Number(row.depositBalance);
      const start = row.membershipStart ? parseDate(row.membershipStart) : new Date();
      const end = row.membershipEnd ? parseDate(row.membershipEnd) : (start ? addCalendarMonth(start) : undefined);
      let reason = "";
      if (!name || name.length > 120) reason = "Enter a name up to 120 characters.";
      else if (!/^\d{10}$/.test(mobile)) reason = "Enter a valid 10-digit mobile number.";
      else if (seenMobiles.has(mobile) || await M.Student.exists({ mobile, status: "active" })) reason = "This mobile number is already assigned to an active student.";
      else if (!email && row.email) reason = "Enter a valid email address.";
      else if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reason = "Enter a valid email address.";
      else if (address.length > 300) reason = "Address must be 300 characters or fewer.";
      else if (note.length > 500) reason = "Note must be 500 characters or fewer.";
      else if (!["A", "B"].includes(hall) || !/^([AB])\d+$/.test(seat) || seat[0] !== hall) reason = "Choose a valid seat in the selected hall.";
      else if (!Number.isFinite(depositBalance) || depositBalance < 0) reason = "Deposit balance must be zero or greater.";
      else if (start === undefined || end === undefined || (end && start && end <= start)) reason = "Use valid YYYY-MM-DD membership dates with end after start.";
      if (reason) {
        errors.push({ row: rowNumber, name, error: reason });
        continue;
      }
      seenMobiles.add(mobile);
      let student, membership, claimedSeat;
      try {
        student = await M.Student.create({
          studentId: await nextStudentId(), name, mobile,
          email: email || undefined, address: address || undefined,
          note: note || undefined, hall, seat, status: "active",
          joinedAt: start, membershipStart: start, membershipEnd: end,
          depositBalance,
        });
        claimedSeat = await M.Seat.findOneAndUpdate(
          { number: seat, hall, status: "vacant" },
          { $set: { status: "occupied", student: student._id }, $unset: { reservation: 1, reservedUntil: 1 } },
          { new: true },
        );
        if (!claimedSeat) throw httpError(409, "Seat is not vacant in the seat matrix.");
        membership = await M.Membership.create({ student: student._id, start, end, fee: 0 });
        imported.push({ row: rowNumber, studentId: student.studentId, name: student.name });
      } catch (error) {
        if (membership) await M.Membership.deleteOne({ _id: membership._id }).catch(() => {});
        if (claimedSeat) await M.Seat.updateOne(
          { _id: claimedSeat._id, student: student._id },
          { $set: { status: "vacant" }, $unset: { student: 1 } },
        ).catch(() => {});
        if (student) await M.Student.deleteOne({ _id: student._id }).catch(() => {});
        errors.push({ row: rowNumber, name, error: error.status === 409 ? error.message : "Could not save this student. Check the row and try again." });
      }
    }
    res.status(200).json({ imported: imported.length, students: imported, errors });
  }),
);
app.post(
  "/api/admin/drive/database-backup",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const zlib = require("zlib");
    const snapshot = { createdAt: new Date().toISOString(), collections: {} };
    for (const [key, Model] of Object.entries({
      users: M.User,
      students: M.Student,
      seats: M.Seat,
      payments: M.Payment,
      activities: M.Activity,
      enquiries: M.Enquiry,
      memberships: M.Membership,
      reservations: M.Reservation,
      settings: M.Settings,
      receiptCounters: M.ReceiptCounter,
      studentCounters: M.StudentCounter,
      driveFiles: M.DriveFile,
    })) {
      snapshot.collections[key] = await Model.find().lean();
    }
    const buffer = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot)));
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const f = await Drive.upload({
      category: "database_backups",
      fileName: `study-library-backup-${stamp}.json.gz`,
      mimeType: "application/gzip",
      buffer,
      uploadKey: `database-backup:${stamp}`,
    });
    res.status(201).json(f);
  }),
);
app.post(
  "/api/auth/login",
  authLimit,
  wrap(async (req, res) => {
    const { username, password } = req.body;
    const cleanUsername = String(username || "")
      .trim()
      .toLowerCase();
    const user = await M.User.findOne({ username: cleanUsername });
    if (!user || !(await bcrypt.compare(password || "", user.passwordHash)))
      return res.status(401).json({ error: "Invalid username or password." });
    if (!user.active)
      return res
        .status(403)
        .json({ error: "Your account is inactive. Contact an administrator." });
    const token = jwt.sign(
      { id: user.id, role: user.role, name: user.name },
      process.env.JWT_SECRET,
      { expiresIn: "12h" },
    );
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        role: user.role,
        isMaster: user.username === "info@sarvontech.in",
      },
    });
  }),
);
app.get(
  "/api/auth/me",
  auth,
  (req, res) => res.json({
    id: req.user.id,
    name: req.user.name,
    username: req.user.username,
    role: req.user.role,
    isMaster: req.user.isMaster,
  }),
);
app.get(
  "/api/dashboard",
  auth,
  wrap(async (req, res) => {
    const [seats, students, expiring, enquiries] = await Promise.all([
      M.Seat.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      M.Student.countDocuments({ status: "active" }),
      M.Student.countDocuments({
        status: "active",
        membershipEnd: {
          $lte: new Date(Date.now() + 7 * 864e5),
          $gte: new Date(),
        },
      }),
      M.Enquiry.countDocuments({ status: { $in: ["New", "Follow-up"] } }),
    ]);
    const result = {
      seats: Object.fromEntries(seats.map((x) => [x._id, x.count])),
      students,
      expiring,
      enquiries,
    };
    if (req.user.role === "admin") {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const [daily, monthly] = await Promise.all([
        M.Payment.aggregate([
          {
            $match: {
              type: { $nin: ["refund", "deposit"] },
              createdAt: { $gte: today },
            },
          },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ]),
        M.Payment.aggregate([
          {
            $match: {
              type: { $nin: ["refund", "deposit"] },
              createdAt: {
                $gte: new Date(today.getFullYear(), today.getMonth(), 1),
              },
            },
          },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ]),
      ]);
      result.dailyCollections = daily[0]?.total || 0;
      result.monthlyCollections = monthly[0]?.total || 0;
    }
    res.json(result);
  }),
);
app.get(
  "/api/bootstrap",
  auth,
  wrap(async (req, res) => {
    await expireReservations();
    const isAdmin = req.user.role === "admin";
    const [seats, students, settingsDoc, collections, driveCred] =
      await Promise.all([
        M.Seat.find()
          .select("number hall status student")
          .populate("student", "studentId name")
          .lean(),
        M.Student.find()
          .select("studentId name mobile email hall seat status membershipEnd depositBalance createdAt")
          .sort({ createdAt: -1 })
          .lean(),
        M.Settings.findOne().lean(),
        isAdmin
          ? M.Payment.aggregate([
              {
                $match: {
                  type: { $nin: ["deposit", "refund", "Security deposit"] },
                },
              },
              { $group: { _id: null, total: { $sum: "$amount" } } },
            ])
          : Promise.resolve(null),
        isAdmin
          ? M.DriveCredential.findOne({ key: "primary" })
              .select("accountEmail rootFolderId connectedAt")
              .lean()
          : Promise.resolve(null),
      ]);
    const s = settingsDoc || {};
    res.json({
      seats,
      students,
      settings: {
        libraryName: s.libraryName,
        hallAFee: s.hallAFee,
        hallBFee: s.hallBFee,
        securityDeposit: s.securityDeposit,
      },
      ...(isAdmin
        ? {
            operationalCollections: collections?.[0]?.total || 0,
            drive: {
              connected: !!driveCred,
              email: driveCred?.accountEmail,
              rootFolderId: driveCred?.rootFolderId,
              connectedAt: driveCred?.connectedAt,
            },
          }
        : {}),
    });
  }),
);
app.get(
  "/api/settings/public",
  auth,
  wrap(async (req, res) => {
    const s = (await M.Settings.findOne().lean()) || {};
    res.json({
      libraryName: s.libraryName,
      hallAFee: s.hallAFee,
      hallBFee: s.hallBFee,
      securityDeposit: s.securityDeposit,
    });
  }),
);
app.get(
  "/api/seats",
  auth,
  wrap(async (req, res) => {
    await expireReservations();
    res.json(
      await M.Seat.find(req.query.hall ? { hall: req.query.hall } : {})
        .populate("student", "studentId name mobile")
        .populate("reservation", "name mobile expiresAt")
        .lean(),
    );
  }),
);
app.get(
  "/api/students",
  auth,
  wrap(async (req, res) => {
    const q = String(req.query.q || "").trim();
    const filter = q
      ? {
          $or: [
            { name: { $regex: q, $options: "i" } },
            { mobile: { $regex: q, $options: "i" } },
            { studentId: { $regex: q, $options: "i" } },
          ],
        }
      : {};
    if (req.query.hall) filter.hall = req.query.hall;
    res.json(
      await M.Student.find(filter).sort({ createdAt: -1 }).limit(100).lean(),
    );
  }),
);
app.post(
  "/api/admissions",
  auth,
  wrap(async (req, res) =>
    res.status(201).json(await createAdmission(req, req.body)),
  ),
);
app.post(
  "/api/enquiries",
  auth,
  wrap(async (req, res) => {
    const { name, mobile, email, hall, preferredSeat, followUpAt, notes } =
      req.body;
    if (!String(name || "").trim() || !/^\d{10}$/.test(String(mobile || "")))
      return res
        .status(400)
        .json({
          error: "Enter the enquiry name and a valid 10-digit mobile number.",
        });
    const enquiry = await M.Enquiry.create({
      name: String(name).trim(),
      mobile,
      email,
      hall,
      preferredSeat,
      followUpAt,
      notes,
    });
    await log(
      req,
      "enquiry_created",
      `${req.user.name} recorded an enquiry for ${enquiry.name}.`,
    );
    res.status(201).json(enquiry);
  }),
);
app.get(
  "/api/enquiries",
  auth,
  wrap(async (req, res) => {
    const filter = {
      $or: [{ deletedAt: { $exists: false } }, { deletedAt: null }],
      ...(req.query.status ? { status: req.query.status } : {}),
    };
    res.json(
      await M.Enquiry.find(filter)
        .populate("convertedStudent", "studentId name")
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
    );
  }),
);
app.patch(
  "/api/enquiries/:id",
  auth,
  wrap(async (req, res) => {
    const enquiry = await M.Enquiry.findById(req.params.id);
    if (!enquiry) return res.status(404).json({ error: "Enquiry not found." });
    if (enquiry.status === "Converted")
      return res
        .status(409)
        .json({ error: "A converted enquiry is read-only." });
    const allowed = [
      "name",
      "mobile",
      "email",
      "hall",
      "preferredSeat",
      "followUpAt",
      "notes",
      "status",
    ];
    const previous = {};
    for (const k of allowed)
      if (req.body[k] !== undefined) {
        previous[k] = enquiry[k];
        enquiry[k] = req.body[k];
      }
    await enquiry.save();
    await log(
      req,
      "enquiry_updated",
      `${req.user.name} updated enquiry ${enquiry.name}.`,
      undefined,
      undefined,
    );
    res.json({ enquiry, previous });
  }),
);
app.post(
  "/api/enquiries/:id/convert",
  auth,
  wrap(async (req, res) => {
    const enquiry = await M.Enquiry.findById(req.params.id);
    if (!enquiry) return res.status(404).json({ error: "Enquiry not found." });
    if (enquiry.status === "Not Interested")
      return res
        .status(409)
        .json({ error: "This enquiry is marked Not Interested." });
    if (enquiry.convertedStudent) {
      const student = await M.Student.findById(enquiry.convertedStudent);
      return res.json({
        student,
        payments: await M.Payment.find({ student: student._id }).sort({
          createdAt: 1,
        }),
        replayed: true,
      });
    }
    const result = await createAdmission(
      req,
      {
        ...req.body,
        name: req.body.name || enquiry.name,
        mobile: req.body.mobile || enquiry.mobile,
        email: req.body.email || enquiry.email,
        hall: req.body.hall || enquiry.hall,
      },
      { enquiry },
    );
    enquiry.status = "Converted";
    enquiry.convertedStudent = result.student._id;
    enquiry.convertedAt = new Date();
    await enquiry.save();
    res.status(201).json(result);
  }),
);
app.get(
  "/api/reservations",
  auth,
  wrap(async (req, res) => {
    await expireReservations();
    const filter = req.query.status ? { status: req.query.status } : {};
    res.json(
      await M.Reservation.find(filter)
        .populate("payment")
        .populate("convertedStudent", "studentId name")
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
    );
  }),
);
app.post(
  "/api/reservations",
  auth,
  wrap(async (req, res) => {
    await expireReservations();
    const key = operationKey(req);
    if (!key)
      return res
        .status(400)
        .json({
          error: "Idempotency-Key is required for a reservation payment.",
        });
    const prior = await M.Reservation.findOne({ idempotencyKey: key });
    if (prior) {
      const payment = prior.payment
        ? await M.Payment.findById(prior.payment)
        : await M.Payment.findOne({ idempotencyKey: `reservation:${key}` });
      if (payment)
        return res.json({ reservation: prior, payment, replayed: true });
      if (prior.status !== "reserved")
        return res
          .status(409)
          .json({ error: "This reservation request has already been closed." });
    }
    const { name, mobile, email, hall, seat, advance, method, transactionId } =
      req.body;
    if (
      !String(name || "").trim() ||
      !/^\d{10}$/.test(String(mobile || "")) ||
      !["A", "B"].includes(hall) ||
      !Number.isFinite(Number(advance)) ||
      Number(advance) <= 0 ||
      !validMethod(method, transactionId)
    )
      return res
        .status(400)
        .json({
          error:
            "Enter student name, valid mobile, vacant seat, positive advance, and payment details.",
        });
    const settings = await M.Settings.findOne();
    let reservation = prior;
    if (!reservation) {
      reservation = await M.Reservation.create({
        idempotencyKey: key,
        name: String(name).trim(),
        mobile,
        email,
        hall,
        seat,
        advance: Number(advance),
        expiresAt: new Date(
          Date.now() + (Number(settings?.reservationExpiryDays) || 1) * 864e5,
        ),
        status: "reserved",
      });
      const claimed = await M.Seat.findOneAndUpdate(
        { number: seat, hall, status: "vacant" },
        {
          $set: {
            status: "reserved",
            reservation: reservation._id,
            reservedUntil: reservation.expiresAt,
          },
        },
        { new: true },
      );
      if (!claimed) {
        reservation.status = "cancelled";
        await reservation.save();
        return res.status(409).json({ error: "Seat is no longer vacant." });
      }
    }
    let payment = await M.Payment.findOne({
      idempotencyKey: `reservation:${key}`,
    });
    if (!payment) {
      try {
        payment = await M.Payment.create({
          receiptNumber: await nextReceiptNumber(),
          reservation: reservation._id,
          type: "advance",
          amount: Number(advance),
          method,
          transactionId: method === "UPI" ? transactionId : undefined,
          receivedBy: req.user.id,
          hall,
          seat,
          idempotencyKey: `reservation:${key}`,
        });
      } catch (error) {
        await M.Seat.findOneAndUpdate(
          { number: seat, status: "reserved", reservation: reservation._id },
          {
            $set: { status: "vacant" },
            $unset: { reservation: 1, reservedUntil: 1 },
          },
        );
        reservation.status = "cancelled";
        await reservation.save();
        throw error;
      }
    }
    reservation.payment = payment._id;
    await reservation.save();
    await log(
      req,
      "seat_reserved",
      `${req.user.name} reserved seat ${seat} for ${reservation.name} with ${Number(advance)} advance.`,
      undefined,
      payment._id,
    );
    res.status(201).json({ reservation, payment });
  }),
);
app.post(
  "/api/reservations/:id/convert",
  auth,
  wrap(async (req, res) => {
    const reservation = await M.Reservation.findById(req.params.id);
    if (!reservation)
      return res.status(404).json({ error: "Reservation not found." });
    const result = await createAdmission(req, req.body, { reservation });
    res.status(201).json(result);
  }),
);
app.post(
  "/api/reservations/:id/cancel",
  auth,
  wrap(async (req, res) => {
    const r = await M.Reservation.findById(req.params.id);
    if (!r) return res.status(404).json({ error: "Reservation not found." });
    if (r.status !== "reserved")
      return res
        .status(409)
        .json({ error: "Only an active reservation can be cancelled." });
    await M.Seat.findOneAndUpdate(
      { number: r.seat, hall: r.hall, status: "reserved", reservation: r._id },
      {
        $set: { status: "vacant" },
        $unset: { reservation: 1, reservedUntil: 1 },
      },
    );
    r.status = "cancelled";
    await r.save();
    await log(
      req,
      "reservation_cancelled",
      `${req.user.name} cancelled reservation for seat ${r.seat}.`,
    );
    res.json({ reservation: r, paymentRetained: true });
  }),
);
app.delete(
  "/api/reservations/:id",
  auth,
  wrap(async (req, res) => {
    const reservation = await M.Reservation.findById(req.params.id);
    if (!reservation || reservation.deletedAt)
      return res.status(404).json({ error: "Reservation not found." });
    if (reservation.status === "reserved") {
      await M.Seat.findOneAndUpdate(
        {
          number: reservation.seat,
          hall: reservation.hall,
          status: "reserved",
          reservation: reservation._id,
        },
        {
          $set: { status: "vacant" },
          $unset: { reservation: 1, reservedUntil: 1 },
        },
      );
      reservation.status = "cancelled";
    }
    reservation.deletedAt = new Date();
    await reservation.save();
    await log(
      req,
      "reservation_deleted",
      `${req.user.name} removed reservation for ${reservation.name} at seat ${reservation.seat}.`,
    );
    res.json({ deleted: true, paymentRetained: true });
  }),
);
app.post(
  "/api/students/:id/seat",
  auth,
  wrap(async (req, res) => {
    const student = await M.Student.findById(req.params.id);
    if (!student || student.status !== "active")
      return res.status(404).json({ error: "Active student not found." });
    const { hall, seat } = req.body;
    if (
      !["A", "B"].includes(hall) ||
      !/^([AB])\d+$/.test(String(seat || "")) ||
      seat[0] !== hall
    )
      return res
        .status(400)
        .json({ error: "Choose a seat in the selected hall." });
    const previous = await moveStudentSeat(student, hall, seat);
    if (!previous) return res.json({ student, unchanged: true });
    await log(
      req,
      "seat_changed",
      `${req.user.name} changed ${student.name}'s seat from ${previous.seat} to ${seat}.`,
      student._id,
      undefined,
    );
    res.json({ student, previous });
  }),
);
app.post(
  "/api/students/:id/renew",
  auth,
  wrap(async (req, res) => {
    const key = operationKey(req);
    if (!key)
      return res
        .status(400)
        .json({ error: "Idempotency-Key is required for membership renewal." });
    let student = await M.Student.findById(req.params.id);
    if (!student || student.status !== "active")
      return res.status(404).json({ error: "Active student not found." });
    const existing = await M.Membership.findOne({ operationKey: key }).populate(
      "payment",
    );
    if (existing) {
      if (existing.status === "cancelled")
        return res
          .status(409)
          .json({
            error: "This renewal attempt was cancelled; use a new request key.",
          });
      student.membershipStart = existing.start;
      student.membershipEnd = existing.end;
      await student.save();
      return res.json({
        student,
        membership: existing,
        payment: existing.payment,
        emailStatus: existing.payment?.deliveryStatus?.toLowerCase() ||
          (student.email ? "skipped_not_configured" : "skipped_no_email"),
        replayed: true,
      });
    }
    const hall = req.body.hall || student.hall,
      seat = req.body.seat || student.seat,
      method = req.body.method,
      transactionId = req.body.transactionId;
    let requestedStart;
    if (req.body.startDate) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(req.body.startDate));
      if (!match)
        return res.status(400).json({ error: "Choose a valid renewal start date." });
      requestedStart = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      if (
        requestedStart.getFullYear() !== Number(match[1]) ||
        requestedStart.getMonth() !== Number(match[2]) - 1 ||
        requestedStart.getDate() !== Number(match[3])
      )
        return res.status(400).json({ error: "Choose a valid renewal start date." });
    }
    const fee = Number(req.body.fee);
    const note = String(req.body.note || "").trim().slice(0, 300);
    if (!Number.isFinite(fee) || fee < 0 || !validMethod(method, transactionId))
      return res
        .status(400)
        .json({
          error:
            "Enter a valid fee and payment method; UPI requires its transaction ID.",
        });
    const previous = await moveStudentSeat(student, hall, seat);
    const start = requestedStart ||
      (student.membershipEnd && new Date(student.membershipEnd) > new Date()
        ? new Date(student.membershipEnd)
        : new Date());
    const end = addCalendarMonth(start);
    let membership;
    try {
      membership = await M.Membership.create({
        student: student._id,
        start,
        end,
        fee,
        operationKey: key,
      });
      const payment = await M.Payment.create({
        receiptNumber: await nextReceiptNumber(),
        student: student._id,
        type: "membership",
        amount: fee,
        method,
        transactionId: method === "UPI" ? transactionId : undefined,
        receivedBy: req.user.id,
        hall,
        seat,
        remarks: note || undefined,
        idempotencyKey: `renew:${key}`,
      });
      membership.payment = payment._id;
      await membership.save();
      student.membershipStart = start;
      student.membershipEnd = end;
      await student.save();
      const emailStatus = !student.email ? "skipped_no_email" :
        !process.env.BREVO_API_KEY || !process.env.BREVO_FROM_EMAIL
          ? "skipped_not_configured" : "queued";
      await log(
        req,
        "renewal",
        `${req.user.name} renewed ${student.name}'s membership through ${end.toISOString().slice(0, 10)}.`,
        student._id,
        payment._id,
      );
      res.status(201).json({ student, membership, payment, emailStatus });
      if (emailStatus === "queued") {
        setImmediate(async () => {
          try {
            const mailPayment = await M.Payment.findById(payment._id)
              .populate("student")
              .populate("receivedBy", "name");
            await sendReceiptEmail(mailPayment, req.user.name);
          } catch (mailError) {
            console.error("Renewal receipt email failed:", mailError.message);
          }
        });
      }
    } catch (error) {
      if (membership) {
        membership.status = "cancelled";
        membership.cancelledAt = new Date();
        membership.cancellationReason = "Renewal operation did not complete.";
        await membership.save().catch(() => {});
      }
      if (previous)
        await moveStudentSeat(student, previous.hall, previous.seat).catch(
          () => {},
        );
      throw error;
    }
  }),
);
app.post(
  "/api/memberships/:id/cancel",
  auth,
  wrap(async (req, res) => {
    const membership = await M.Membership.findById(req.params.id);
    if (!membership)
      return res.status(404).json({ error: "Membership not found." });
    if (membership.status !== "active")
      return res.status(409).json({ error: "Membership is not active." });
    const student = await M.Student.findById(membership.student);
    if (!student) return res.status(404).json({ error: "Student not found." });
    const released = await M.Seat.findOneAndUpdate(
      {
        number: student.seat,
        hall: student.hall,
        status: "occupied",
        student: student._id,
      },
      { $set: { status: "vacant" }, $unset: { student: 1 } },
      { new: true },
    );
    if (!released)
      return res
        .status(409)
        .json({ error: "Student seat could not be safely released." });
    membership.status = "cancelled";
    membership.cancelledAt = new Date();
    membership.cancellationReason = String(
      req.body.reason || "Membership cancelled",
    ).slice(0, 300);
    await membership.save();
    student.status = "left";
    student.membershipEnd = new Date();
    await student.save();
    await M.Membership.updateMany(
      { student: student._id, status: "active" },
      {
        $set: {
          status: "cancelled",
          cancelledAt: new Date(),
          cancellationReason: membership.cancellationReason,
        },
      },
    );
    await log(
      req,
      "membership_cancelled",
      `${req.user.name} cancelled ${student.name}'s membership and released seat ${released.number}.`,
      student._id,
      membership.payment,
    );
    res.json({ student, membership, depositBalance: student.depositBalance });
  }),
);
app.post(
  "/api/students/:id/leave",
  auth,
  wrap(async (req, res) => {
    const key = operationKey(req);
    if (!key)
      return res
        .status(400)
        .json({
          error: "Idempotency-Key is required for a leave/refund operation.",
        });
    const student = await M.Student.findById(req.params.id);
    if (!student) return res.status(404).json({ error: "Student not found." });
    const refundKey = `leave:${key}`;
    let refund = await M.Payment.findOne({ idempotencyKey: refundKey });
    if (!refund) {
      if (student.status !== "active")
        return res
          .status(409)
          .json({
            error:
              "Student has already left; use the original operation key to retry.",
          });
      if (!validMethod(req.body.method, req.body.transactionId))
        return res
          .status(400)
          .json({
            error: "Choose Cash or UPI; UPI requires a transaction ID.",
          });
      const pending = Number(req.body.pendingFee || 0);
      const deductions = Array.isArray(req.body.deductions)
        ? req.body.deductions
        : [];
      if (
        !Number.isFinite(pending) ||
        pending < 0 ||
        deductions.some(
          (d) =>
            !Number.isFinite(Number(d.amount)) ||
            Number(d.amount) < 0 ||
            (Number(d.amount) > 0 && !String(d.reason || "").trim()),
        )
      )
        return res
          .status(400)
          .json({ error: "Enter valid pending fees and deduction reasons." });
      const deductionTotal = deductions.reduce(
        (sum, d) => sum + Number(d.amount),
        pending,
      );
      if (deductionTotal > student.depositBalance)
        return res
          .status(400)
          .json({ error: "Deductions exceed the available security deposit." });
      const settings = await M.Settings.findOne();
      refund = await M.Payment.create({
        receiptNumber: await nextReceiptNumber(),
        student: student._id,
        type: "refund",
        amount: student.depositBalance - deductionTotal,
        method: req.body.method,
        transactionId:
          req.body.method === "UPI" ? req.body.transactionId : undefined,
        receivedBy: req.user.id,
        hall: student.hall,
        seat: student.seat,
        idempotencyKey: refundKey,
        remarks: JSON.stringify({
          pendingFee: pending,
          deductions,
          deposit: student.depositBalance,
        }),
      });
    }
    if (student.status === "active") {
      const seat = await M.Seat.findOneAndUpdate(
        {
          number: student.seat,
          hall: student.hall,
          status: "occupied",
          student: student._id,
        },
        { $set: { status: "vacant" }, $unset: { student: 1 } },
        { new: true },
      );
      if (!seat)
        return res
          .status(409)
          .json({
            error:
              "Refund is recorded, but the seat no longer matches this student; admin review is required.",
          });
      student.status = "left";
      student.depositBalance = 0;
      student.membershipEnd = new Date();
      await student.save();
      await M.Membership.updateMany(
        { student: student._id, status: "active" },
        {
          $set: {
            status: "cancelled",
            cancelledAt: new Date(),
            cancellationReason: "Student leaving",
          },
        },
      );
    }
    await log(
      req,
      "deposit_refund",
      `${req.user.name} processed ${refund.amount} refund for ${student.name}; deductions recorded in refund remarks.`,
      student._id,
      refund._id,
    );
    res.status(200).json({ student, refund });
  }),
);
app.post(
  "/api/students/:id/payments",
  auth,
  wrap(async (req, res) => {
    const key = operationKey(req);
    if (!key)
      return res
        .status(400)
        .json({ error: "Idempotency-Key is required for payment recording." });
    const idempotencyKey = "record:" + key;
    const existing = await M.Payment.findOne({ idempotencyKey });
    if (existing) return res.json({ payment: existing, replayed: true });
    const student = await M.Student.findById(req.params.id);
    if (!student || student.status !== "active")
      return res.status(404).json({ error: "Active student not found." });
    const amount = Number(req.body.amount),
      method = req.body.method,
      transactionId = req.body.transactionId;
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !validMethod(method, transactionId)
    )
      return res
        .status(400)
        .json({
          error:
            "Enter a positive amount and valid payment method; UPI requires its transaction ID.",
        });
    const settings = await M.Settings.findOne();
    const payment = await M.Payment.create({
      receiptNumber: await nextReceiptNumber(),
      student: student._id,
      type: "other",
      amount,
      method,
      transactionId: method === "UPI" ? transactionId : undefined,
      receivedBy: req.user.id,
      hall: student.hall,
      seat: student.seat,
      remarks: String(req.body.description || "Other payment").slice(0, 300),
      idempotencyKey,
    });
    await log(
      req,
      "payment_recorded",
      req.user.name +
        " recorded " +
        amount +
        " payment for " +
        student.name +
        ".",
      student._id,
      payment._id,
    );
    res.status(201).json({ payment });
  }),
);
app.get(
  "/api/payments",
  auth,
  wrap(async (req, res) => {
    const payments = await M.Payment.find()
      .populate("student", "studentId name hall seat email")
      .populate("reservation", "name mobile hall seat")
      .sort({ createdAt: -1 })
      .limit(300)
      .lean();
    res.json(payments);
  }),
);
app.get(
  "/api/students/:id/history",
  auth,
  wrap(async (req, res) => {
    const student = await M.Student.findById(req.params.id);
    if (!student) return res.status(404).json({ error: "Student not found." });
    const [payments, memberships, activities] = await Promise.all([
      M.Payment.find({ student: student._id }).sort({ createdAt: -1 }).lean(),
      M.Membership.find({ student: student._id }).sort({ start: -1 }).lean(),
      M.Activity.find({ student: student._id })
        .populate("user", "name")
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    res.json({ student, payments, memberships, activities });
  }),
);
app.delete(
  "/api/students/:id",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const student = await M.Student.findById(req.params.id);
    if (!student) return res.status(404).json({ error: "Student not found." });
    await Promise.all([
      M.Seat.updateMany(
        { student: student._id },
        { $set: { status: "vacant" }, $unset: { student: 1 } },
      ),
      M.Membership.deleteMany({ student: student._id }),
      M.Payment.deleteMany({ student: student._id }),
      M.Reservation.updateMany(
        { $or: [{ student: student._id }, { convertedStudent: student._id }] },
        { $unset: { student: 1, convertedStudent: 1 } },
      ),
      M.Enquiry.updateMany(
        { convertedStudent: student._id },
        { $unset: { convertedStudent: 1 } },
      ),
    ]);
    await M.Student.deleteOne({ _id: student._id });
    await log(
      req,
      "student_deleted",
      `${req.user.name} deleted student ${student.name} (${student.studentId}).`,
    );
    res.json({ deleted: true, id: student._id, studentId: student.studentId });
  }),
);
async function makeReceipt(payment, receivedBy) {
  const person = payment.student || payment.reservation;
  if (!person) throw httpError(404, "Receipt owner was not found.");
  const settings = (await M.Settings.findOne().lean()) || {};
  const hall = payment.hall || person.hall || "—";
  const seat = payment.seat || person.seat || "—";
  const amount = Number(payment.amount || 0);
  const depositBalance = Number(person.depositBalance || 0);
  const typeLabels = {
    membership: "Monthly membership",
    deposit: "Security deposit",
    advance: "Reservation advance",
    refund: "Security deposit refund",
    other: "Other payment",
  };
  let refundDetails = null;
  if (payment.type === "refund" && payment.remarks) {
    try {
      refundDetails = JSON.parse(payment.remarks);
    } catch {
      refundDetails = null;
    }
  }
  const noteText = payment.type === "refund"
    ? person.note || ""
    : payment.remarks || person.note || "";
  const doc = new PDFDocument({ size: "A4", margin: 0 });
  const parts = [];
  doc.on("data", (part) => parts.push(part));
  const done = new Promise((resolve) =>
    doc.on("end", () => resolve(Buffer.concat(parts))),
  );
  const pageWidth = doc.page.width;
  const contentX = 42;
  const contentWidth = pageWidth - contentX * 2;
  const logoPath = require("path").join(__dirname, "..", "public", "logo.png");
  const hasLogo = require("fs").existsSync(logoPath);
  const libraryName = settings.libraryName || "StudySpace Library";
  const contactLine = [settings.contactPhone, settings.contactEmail]
    .filter(Boolean)
    .join("  |  ");
  const money = (value) => `INR ${Number(value || 0).toLocaleString("en-IN")}`;
  const rule = (y) => {
    doc.moveTo(contentX, y).lineTo(pageWidth - contentX, y)
      .lineWidth(0.7).strokeColor("#DCE6E0").stroke();
  };

  if (hasLogo) {
    doc.save();
    doc.opacity(0.075);
    doc.image(logoPath, (pageWidth - 300) / 2, 305, { fit: [300, 300] });
    doc.restore();
  }

  // Keep the manual receipt's logo, centered library name, and contact header, in color.
  doc.rect(0, 0, pageWidth, 145).fill("#123F36");
  doc.rect(0, 140, pageWidth, 5).fill("#EF7625");
  doc.roundedRect(contentX, 28, 86, 86, 14).fill("#FFFFFF");
  if (hasLogo) doc.image(logoPath, contentX + 5, 33, { fit: [76, 76] });
  doc.font("Helvetica-Bold").fontSize(20).fillColor("#FFFFFF");
  doc.text(libraryName, 145, 35, { width: 280, lineBreak: false });
  doc.font("Helvetica").fontSize(8.5).fillColor("#D8E8E1");
  doc.text("LIBRARY MEMBERSHIP & PAYMENTS", 146, 64, { characterSpacing: 1.2 });
  if (contactLine) doc.text(contactLine, 146, 84, { width: 285, lineBreak: false });
  doc.roundedRect(pageWidth - 145, 47, 103, 37, 10).fill("#FFFFFF");
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#185C44");
  doc.text(payment.type === "refund" ? "REFUND RECEIPT" : "PAYMENT RECEIPT", pageWidth - 139, 61, { width: 91, align: "center" });

  doc.font("Helvetica-Bold").fontSize(8).fillColor("#73847B");
  doc.text("RECEIPT NUMBER", contentX, 169);
  doc.fontSize(16).fillColor("#183D32");
  doc.text(payment.receiptNumber, contentX, 183);
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#73847B");
  doc.text("ISSUED", pageWidth - contentX - 150, 169, { width: 150, align: "right" });
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#263D34");
  doc.text(new Date(payment.createdAt).toLocaleString("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
  }), pageWidth - contentX - 185, 184, { width: 185, align: "right" });

  doc.roundedRect(contentX, 221, contentWidth, 112, 12)
    .fillAndStroke("#F3F8F5", "#DFE9E3");
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#73847B")
    .text("RECEIVED FROM", contentX + 16, 237);
  doc.font("Helvetica-Bold").fontSize(17).fillColor("#183D32");
  doc.text(person.name || "Library customer", contentX + 16, 253, {
    width: 300, lineBreak: false,
  });
  doc.font("Helvetica").fontSize(9.5).fillColor("#52645B");
  const studentLine = [
    person.studentId ? `Student ID: ${person.studentId}` : null,
    person.mobile ? `Mobile: ${person.mobile}` : null,
  ].filter(Boolean).join("   |   ");
  doc.text(studentLine || "Reservation customer", contentX + 16, 281, {
    width: 315, lineBreak: false,
  });
  doc.roundedRect(pageWidth - contentX - 143, 241, 127, 70, 10).fill("#FFFFFF");
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#73847B")
    .text("HALL  /  SEAT", pageWidth - contentX - 133, 253, { width: 107, align: "center" });
  doc.font("Helvetica-Bold").fontSize(15).fillColor("#185C44")
    .text(`${hall}  /  ${seat}`, pageWidth - contentX - 133, 272, { width: 107, align: "center" });

  doc.font("Helvetica-Bold").fontSize(10).fillColor("#183D32")
    .text("PAYMENT DETAILS", contentX, 356);
  rule(376);
  const detailRows = [
    ["Payment for", typeLabels[payment.type] || "Library payment"],
    ["Payment method", payment.method || "—"],
    ["Transaction reference", payment.transactionId || "Not applicable"],
    ["Received by", receivedBy || "Library staff"],
    ["Security deposit balance", money(depositBalance)],
  ];
  let rowY = 391;
  for (const [label, value] of detailRows) {
    doc.font("Helvetica").fontSize(9.5).fillColor("#718078")
      .text(label, contentX + 2, rowY, { width: 190 });
    doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#263D34")
      .text(value, contentX + 205, rowY, { width: contentWidth - 207, align: "right" });
    rowY += 34;
    rule(rowY - 12);
  }

  if (refundDetails) {
    rowY += 5;
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#183D32")
      .text("REFUND BREAKDOWN", contentX, rowY);
    rowY += 19;
    const refundRows = [
      ["Deposit before settlement", money(refundDetails.deposit)],
      ["Pending fees", money(refundDetails.pendingFee)],
      ...(refundDetails.deductions || []).slice(0, 4).map((item) => [
        item.reason || "Deduction", money(item.amount),
      ]),
    ];
    for (const [label, value] of refundRows) {
      doc.font("Helvetica").fontSize(9).fillColor("#718078")
        .text(label, contentX + 2, rowY, { width: 260 });
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#263D34")
        .text(value, pageWidth - contentX - 150, rowY, { width: 148, align: "right" });
      rowY += 21;
    }
  }

  const amountY = Math.max(rowY + 13, 590);
  doc.roundedRect(contentX, amountY, contentWidth, 82, 13).fill("#EAF4EE");
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#557263")
    .text(payment.type === "refund" ? "REFUND AMOUNT" : "AMOUNT PAID", contentX + 17, amountY + 16);
  doc.font("Helvetica-Bold").fontSize(25)
    .fillColor(payment.type === "refund" ? "#B65346" : "#185C44")
    .text(money(amount), contentX + 17, amountY + 34);
  doc.roundedRect(pageWidth - contentX - 94, amountY + 25, 76, 29, 14)
    .fill(payment.type === "refund" ? "#FCEBE8" : "#D6EBDD");
  doc.font("Helvetica-Bold").fontSize(8)
    .fillColor(payment.type === "refund" ? "#A9483D" : "#216A4B")
    .text(payment.type === "refund" ? "REFUNDED" : "RECEIVED", pageWidth - contentX - 90, amountY + 36, { width: 68, align: "center" });

  if (noteText) {
    const noteY = amountY + 101;
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#73847B").text("NOTE", contentX, noteY);
    doc.font("Helvetica").fontSize(9).fillColor("#52645B")
      .text(String(noteText).slice(0, 500), contentX, noteY + 14, {
        width: contentWidth, height: 46, ellipsis: true,
      });
  }
  doc.font("Helvetica").fontSize(8).fillColor("#7D8A83")
    .text("Thank you for choosing us. Please keep this receipt for your records.", contentX, 780, { width: contentWidth, align: "center" });
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#185C44")
    .text(libraryName, contentX, 796, { width: contentWidth, align: "center" });
  doc.end();
  return done;
}async function sendReceiptEmail(
  p,
  senderName,
  { isAdmission = false, payments = [] } = {},
) {
  const recipient = p.student || p.reservation;
  if (!recipient?.email)
    throw httpError(
      400,
      "This student or reservation does not have an email address.",
    );
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_FROM_EMAIL)
    throw httpError(
      503,
      "Brevo API key and verified sender email are not configured.",
    );
  const pdf = await makeReceipt(p, p.receivedBy?.name || senderName);
  const escapeHtml = (value) =>
    String(value || "").replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[char],
    );
  const libName =
    (await M.Settings.findOne())?.libraryName ||
    process.env.BREVO_FROM_NAME ||
    "StudySpace Library";
  const hall = p.hall || recipient.hall || "—",
    seat = p.seat || recipient.seat || "—";
  const depositRow = payments.find((row) => row.type === "deposit");
  const depositAmount = depositRow
    ? Number(depositRow.amount || 0)
    : p.type === "deposit"
      ? Number(p.amount || 0)
      : Number(recipient.depositBalance ?? 0);
  const totalPaid = (payments.length ? payments : [p]).reduce(
    (sum, row) => sum + Number(row.amount || 0),
    0,
  );
  const noteText =
    p.type !== "refund"
      ? p.remarks || recipient.note || ""
      : recipient.note || "";
  const subject = isAdmission
    ? `Welcome to ${libName} · Hall ${hall}, Seat ${seat} (${p.receiptNumber})`
    : p.type === "membership"
      ? `Your renewal library receipt ${p.receiptNumber}`
    : `Your library receipt ${p.receiptNumber}`;
  const encouraging =
    "Welcome! Wishing you focused study sessions, steady progress, and great success ahead.";
  const textContent = isAdmission
    ? `Hello ${recipient.name},\n\n${encouraging}\n\nYour admission is confirmed:\n- Student ID: ${recipient.studentId || "—"}\n- Hall: ${hall}\n- Seat No.: ${seat}\n- Deposit Amount: INR ${depositAmount.toLocaleString("en-IN")}\n- Total Paid: INR ${totalPaid.toLocaleString("en-IN")}\n- Receipt: ${p.receiptNumber}${noteText ? `\n- Note: ${noteText}` : ""}\n\nYour payment receipt PDF is attached.\n\nWarm regards,\n${libName}`
    : `Hello ${recipient.name},\n\nYour payment receipt ${p.receiptNumber} is attached.\n- Amount: INR ${Number(p.amount || 0).toLocaleString("en-IN")}\n- Deposit Amount: INR ${depositAmount.toLocaleString("en-IN")}\n\nThank you,\n${libName}`;
  const htmlContent = isAdmission
    ? `<p>Hello <strong>${escapeHtml(recipient.name)}</strong>,</p><p>${escapeHtml(encouraging)}</p><p><strong>Admission details:</strong><br>Student ID: ${escapeHtml(recipient.studentId || "—")}<br>Hall: <strong>Hall ${escapeHtml(hall)}</strong><br>Seat No.: <strong>${escapeHtml(seat)}</strong><br>Deposit Amount: <strong>INR ${depositAmount.toLocaleString("en-IN")}</strong><br>Total Paid: <strong>INR ${totalPaid.toLocaleString("en-IN")}</strong><br>Receipt: <strong>${escapeHtml(p.receiptNumber)}</strong>${noteText ? `<br>Note: ${escapeHtml(noteText)}` : ""}</p><p>Your payment receipt PDF is attached.</p><p>Warm regards,<br>${escapeHtml(libName)}</p>`
    : `<p>Hello ${escapeHtml(recipient.name)},</p><p>Your payment receipt <strong>${escapeHtml(p.receiptNumber)}</strong> is attached.</p><p>Amount: <strong>INR ${Number(p.amount || 0).toLocaleString("en-IN")}</strong><br>Deposit Amount: <strong>INR ${depositAmount.toLocaleString("en-IN")}</strong></p><p>Thank you,<br>${escapeHtml(libName)}</p>`;
  const body = {
    sender: { email: process.env.BREVO_FROM_EMAIL, name: libName },
    to: [{ email: recipient.email, name: recipient.name }],
    subject,
    textContent,
    htmlContent,
    attachment: [
      { name: `${p.receiptNumber}.pdf`, content: pdf.toString("base64") },
    ],
  };
  try {
    const result = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": process.env.BREVO_API_KEY,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!result.ok) {
      const detail = (await result.text()).slice(0, 500);
      console.error(`Brevo API returned ${result.status}: ${detail}`);
      p.deliveryStatus = "Failed";
      await p.save();
      throw Object.assign(
        httpError(502, "Brevo could not deliver the receipt email."),
        { deliveryStatus: "Failed" },
      );
    }
    const sent = await result.json();
    p.deliveryStatus = "Sent";
    await p.save();
    return { status: "Sent", messageId: sent.messageId };
  } catch (error) {
    if (error.status) throw error;
    p.deliveryStatus = "Failed";
    await p.save();
    console.error("Brevo API request failed:", error.message);
    throw Object.assign(
      httpError(502, "Brevo could not deliver the receipt email."),
      { deliveryStatus: "Failed" },
    );
  }
}
app.post(
  "/api/payments/:id/receipt",
  auth,
  wrap(async (req, res) => {
    const payment = await M.Payment.findById(req.params.id)
      .populate("student")
      .populate("reservation");
    if (!payment) return res.status(404).json({ error: "Payment not found." });
    const buffer = await makeReceipt(payment, req.user.name);
    const category =
      payment.type === "refund" ? "refund_receipts" : "payment_receipts";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${payment.receiptNumber}.pdf"`,
    );
    res.send(buffer);
    setImmediate(() => {
      Drive.upload({
        category,
        fileName: `${payment.receiptNumber}.pdf`,
        buffer,
        uploadKey: `receipt:${payment.id}`,
        payment: payment._id,
      }).catch((error) => console.error("Receipt Drive upload failed:", error.message));
    });
  }),
);
app.post(
  "/api/payments/:id/email",
  auth,
  wrap(async (req, res) => {
    const p = await M.Payment.findById(req.params.id)
      .populate("student")
      .populate("reservation")
      .populate("receivedBy", "name");
    if (!p) return res.status(404).json({ error: "Payment not found." });
    res.json(await sendReceiptEmail(p, req.user.name));
  }),
);
app.get(
  "/api/activities",
  auth,
  wrap(async (req, res) => {
    const filter = req.user.role === "admin" ? {} : { user: req.user.id };
    if (req.query.action) filter.action = String(req.query.action);
    if (req.query.from || req.query.to)
      filter.createdAt = {
        $gte: new Date(req.query.from || 0),
        $lte: new Date(req.query.to || Date.now()),
      };
    res.json(
      await M.Activity.find(filter)
        .populate("user", "name role")
        .populate("student", "studentId name")
        .populate("transaction", "receiptNumber amount type")
        .sort({ createdAt: -1 })
        .limit(Math.min(Number(req.query.limit) || 200, 500))
        .lean(),
    );
  }),
);
app.delete(
  "/api/activities",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    if (!req.user.isMaster)
      return res.status(403).json({ error: "Only the master account can delete activity logs." });
    const result = await M.Activity.deleteMany({});
    res.json({ deleted: result.deletedCount || 0 });
  }),
);
app.delete(
  "/api/activities/:id",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    if (!req.user.isMaster)
      return res.status(403).json({ error: "Only the master account can delete activity logs." });
    if (!mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ error: "Invalid activity log ID." });
    const result = await M.Activity.deleteOne({ _id: req.params.id });
    if (!result.deletedCount) return res.status(404).json({ error: "Activity log not found." });
    res.json({ deleted: 1 });
  }),
);
app.get(
  "/api/settings",
  auth,
  allow("admin"),
  wrap(async (req, res) => res.json((await M.Settings.findOne()) || {})),
);
app.put(
  "/api/settings",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const allowed = [
      "libraryName",
      "contactEmail",
      "contactPhone",
      "hallAFee",
      "hallBFee",
      "securityDeposit",
      "reservationExpiryDays",
    ];
    const next = {};
    for (const key of allowed)
      if (req.body[key] !== undefined) next[key] = req.body[key];
    for (const key of [
      "hallAFee",
      "hallBFee",
      "securityDeposit",
      "reservationExpiryDays",
    ])
      if (
        next[key] !== undefined &&
        (!Number.isFinite(Number(next[key])) ||
          Number(next[key]) < (key === "reservationExpiryDays" ? 1 : 0))
      )
        return res.status(400).json({ error: `Invalid ${key}.` });
    const previous = await M.Settings.findOne({ key: "library" }).lean();
    const updated = await M.Settings.findOneAndUpdate(
      { key: "library" },
      { $set: next },
      { upsert: true, new: true, runValidators: true },
    );
    await log(
      req,
      "settings_updated",
      `${req.user.name} updated library settings.`,
      undefined,
      undefined,
    );
    res.json({ settings: updated, previous });
  }),
);
app.get(
  "/api/users",
  auth,
  allow("admin"),
  wrap(async (req, res) =>
    res.json(
      await M.User.find()
        .select("-passwordHash")
        .sort({ role: 1, name: 1 })
        .lean(),
    ),
  ),
);
app.post(
  "/api/users",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const { name, mobile, email, username, password, shift } = req.body;
    const requestedRole = req.body.role || "coordinator";
    if (!["admin", "coordinator"].includes(requestedRole))
      return res.status(400).json({ error: "Choose a valid account role." });
    if (requestedRole === "admin" && !req.user.isMaster)
      return res.status(403).json({ error: "Only the master account can create admins." });
    const cleanUsername = String(username || "")
      .trim()
      .toLowerCase();
    if (
      !String(name || "").trim() ||
      !/^\d{10}$/.test(String(mobile || "")) ||
      !cleanUsername ||
      !password ||
      password.length < 10
    )
      return res
        .status(400)
        .json({
          error:
            "Enter a name, valid mobile, username, and password with at least 10 characters.",
        });
    const user = await M.User.create({
      name: String(name).trim(),
      mobile,
      email,
      username: cleanUsername,
      shift: requestedRole === "coordinator" ? shift : undefined,
      passwordHash: await bcrypt.hash(password, 12),
      role: requestedRole,
    });
    await log(
      req,
      `${user.role}_created`,
      `${req.user.name} created ${user.role} ${user.name}.`,
    );
    res
      .status(201)
      .json({
        id: user.id,
        name: user.name,
        username: user.username,
        role: user.role,
        active: user.active,
      });
  }),
);
app.patch(
  "/api/users/:id",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const user = await M.User.findById(req.params.id);
    if (!user || user.username === "info@sarvontech.in")
      return res.status(404).json({ error: "User not found." });
    if (user.role === "admin" && !req.user.isMaster)
      return res.status(403).json({ error: "Only the master account can manage admins." });
    const previous = {
      name: user.name,
      mobile: user.mobile,
      email: user.email,
      shift: user.shift,
      active: user.active,
    };
    for (const key of ["name", "mobile", "email", "shift", "active"])
      if (req.body[key] !== undefined) user[key] = req.body[key];
    await user.save();
    await log(
      req,
      `${user.role}_updated`,
      `${req.user.name} updated ${user.role} ${user.name}.`,
      undefined,
      undefined,
    );
    res.json({
      id: user.id,
      name: user.name,
      mobile: user.mobile,
      email: user.email,
      shift: user.shift,
      active: user.active,
      role: user.role,
      previous,
    });
  }),
);
app.post(
  "/api/users/:id/reset-password",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const user = await M.User.findById(req.params.id);
    if (!user || user.username === "info@sarvontech.in")
      return res.status(404).json({ error: "User not found." });
    if (user.role === "admin" && !req.user.isMaster)
      return res.status(403).json({ error: "Only the master account can reset admin passwords." });
    if (typeof req.body.password !== "string" || req.body.password.length < 10)
      return res
        .status(400)
        .json({ error: "Use a password with at least 10 characters." });
    user.passwordHash = await bcrypt.hash(req.body.password, 12);
    await user.save();
    await log(
      req,
      `${user.role}_password_reset`,
      `${req.user.name} reset ${user.role} ${user.name}'s password.`,
    );
    res.json({ id: user.id, status: "Password reset" });
  }),
);
app.get(
  "/api/reports/payment-dashboard",
  auth,
  wrap(async (req, res) => {
    const parseDate = (value, fallback) => {
      if (!value) return fallback;
      const date = new Date(`${value}T00:00:00.000+05:30`);
      return Number.isNaN(date.getTime()) ? null : date;
    };
    const now = new Date();
    const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
    const todayStart = parseDate(todayKey);
    const monthStart = parseDate(`${todayKey.slice(0, 7)}-01`);
    const from = parseDate(req.query.from, monthStart);
    const toStart = parseDate(req.query.to, todayStart);
    if (!from || !toStart || from > toStart)
      return res.status(400).json({ error: "Choose a valid date range." });
    const to = new Date(toStart);
    to.setTime(to.getTime() + 24 * 60 * 60 * 1000 - 1);
    const readPayments = async (start, end) =>
      M.Payment.find({ createdAt: { $gte: start, $lte: end } })
        .populate("student", "studentId name createdAt")
        .populate("reservation", "name")
        .sort({ createdAt: -1 })
        .limit(10000)
        .lean();
    const [rangeRows, todayRows, monthRows] = await Promise.all([
      readPayments(from, to),
      readPayments(todayStart, now),
      readPayments(monthStart, now),
    ]);
    const activeStudentCount = await M.Student.countDocuments({ status: "active" });
    const paidStudentIds = await M.Payment.distinct("student", {
      createdAt: { $gte: from, $lte: to },
      student: { $ne: null },
      type: { $ne: "refund" },
      amount: { $gt: 0 },
    });
    const studentsPaid = paidStudentIds.length
      ? await M.Student.countDocuments({ _id: { $in: paidStudentIds }, status: "active" })
      : 0;
    const summarize = (rows, rangeStart) => {
      const sum = (list) => list.reduce((total, p) => total + Number(p.amount || 0), 0);
      const refunds = rows.filter((p) => p.type === "refund");
      const deposits = rows.filter((p) => p.type === "deposit");
      const earnings = rows.filter((p) => !["deposit", "refund"].includes(p.type));
      const isNew = (p) => p.student?.createdAt && new Date(p.student.createdAt) >= rangeStart;
      const newStudentRows = earnings.filter(isNew);
      const monthlyRows = earnings.filter((p) => p.type === "membership");
      return {
        total: sum(earnings),
        net: sum(earnings) - sum(refunds),
        newEnrollment: sum(newStudentRows),
        existingStudents: sum(earnings.filter((p) => !isNew(p))),
        deposit: sum(deposits),
        monthlyFees: sum(monthlyRows),
        refunds: sum(refunds),
        transactionCount: earnings.length,
      };
    };
    const summary = summarize(rangeRows, from);
    const trendByDay = new Map();
    for (const p of rangeRows) {
      if (["deposit", "refund"].includes(p.type)) continue;
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(p.createdAt));
      trendByDay.set(day, (trendByDay.get(day) || 0) + Number(p.amount || 0));
    }
    res.json({
      from,
      to,
      today: summarize(todayRows, todayStart),
      month: summarize(monthRows, monthStart),
      range: summary,
      studentPayments: {
        total: activeStudentCount,
        paid: studentsPaid,
        remaining: Math.max(0, activeStudentCount - studentsPaid),
      },
      trend: [...trendByDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount })),
      transactions: rangeRows.slice(0, 100).map((p) => ({
        id: p._id,
        receipt: p.receiptNumber,
        name: p.student?.name || p.reservation?.name || "Walk-in",
        studentId: p.student?.studentId,
        type: p.type,
        method: p.method,
        amount: p.amount,
        date: p.createdAt,
      })),
    });
  }),
);
app.get(
  "/api/reports/financial",
  auth,
  allow("admin"),
  wrap(async (req, res) => {
    const from = req.query.from
      ? new Date(req.query.from)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const to = req.query.to ? new Date(req.query.to) : new Date();
    to.setHours(23, 59, 59, 999);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()))
      return res.status(400).json({ error: "Use valid from and to dates." });
    const payments = await M.Payment.find({
      createdAt: { $gte: from, $lte: to },
    })
      .populate("student", "hall")
      .populate("receivedBy", "name")
      .limit(10000)
      .lean();
    const revenue = payments.filter(
      (p) => !["deposit", "refund"].includes(p.type),
    );
    const sum = (rows) => rows.reduce((a, p) => a + Number(p.amount || 0), 0);
    const group = (rows, keyFn) => {
      const out = {};
      for (const row of rows) {
        const key = keyFn(row) || "Unknown";
        out[key] = (out[key] || 0) + Number(row.amount || 0);
      }
      return out;
    };
    const [newAdmissions, renewals, seats] = await Promise.all([
      M.Student.countDocuments({ createdAt: { $gte: from, $lte: to } }),
      M.Membership.countDocuments({ createdAt: { $gte: from, $lte: to } }),
      M.Seat.aggregate([
        {
          $group: {
            _id: { hall: "$hall", status: "$status" },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);
    res.json({
      from,
      to,
      revenue: sum(revenue),
      cash: sum(revenue.filter((p) => p.method === "Cash")),
      upi: sum(revenue.filter((p) => p.method === "UPI")),
      depositCollected: sum(payments.filter((p) => p.type === "deposit")),
      depositRefunds: sum(payments.filter((p) => p.type === "refund")),
      byType: group(revenue, (p) => p.type),
      byHall: group(revenue, (p) => p.hall || p.student?.hall),
      byCoordinator: group(revenue, (p) => p.receivedBy?.name),
      newAdmissions,
      renewals,
      seats: Object.fromEntries(
        seats.map((s) => [`${s._id.hall}_${s._id.status}`, s.count]),
      ),
    });
  }),
);
app.use((err, req, res, next) => {
  console.error(err);
  res
    .status(err.status || 500)
    .json({
      error:
        err.code === 11000
          ? "That record already exists."
          : err.message || "Unexpected server error.",
    });
});
const port = Number(process.env.PORT || 4000);
function startKeepAlive() {
  const baseUrl = String(
    process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL || "",
  ).replace(/\/+$/, "");
  if (!baseUrl) return;
  const ping = () =>
    fetch(`${baseUrl}/api/wakeup`).catch((err) =>
      console.warn("Keep-alive ping failed:", err.message),
    );
  setInterval(ping, 10 * 60 * 1000).unref();
}
mongoose
  .connect(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/study-library")
  .then(async () => {
    const seatOps = [];
    if ((await M.Seat.countDocuments()) < 191) {
      for (const [hall, count] of [
        ["A", 103],
        ["B", 88],
      ])
        for (let i = 1; i <= count; i++) {
          const number = `${hall}${i}`;
          seatOps.push({
            updateOne: {
              filter: { number },
              update: { $setOnInsert: { number, hall, status: "vacant" } },
              upsert: true,
            },
          });
        }
      if (seatOps.length) await M.Seat.bulkWrite(seatOps, { ordered: false });
    }
    const existingStudentCount = await M.Student.countDocuments();
    try {
      await M.StudentCounter.updateOne(
        { key: "student_ids" },
        { $setOnInsert: { sequence: existingStudentCount } },
        { upsert: true },
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    if (
      process.env.MASTER_USER_PASSWORD &&
      !(await M.User.exists({ username: "info@sarvontech.in" }))
    ) {
      await M.User.create({
        name: "SarvonTech Master",
        mobile: process.env.MASTER_USER_MOBILE || "9999999998",
        email: "info@sarvontech.in",
        username: "info@sarvontech.in",
        passwordHash: await bcrypt.hash(process.env.MASTER_USER_PASSWORD, 12),
        role: "admin",
      });
    }
    if (
      process.env.INITIAL_ADMIN_PASSWORD &&
      !(await M.User.exists({
        username: String(
          process.env.INITIAL_ADMIN_USERNAME || "admin",
        ).toLowerCase(),
      }))
    ) {
      await M.User.create({
        name: process.env.INITIAL_ADMIN_NAME || "Library Administrator",
        mobile: process.env.INITIAL_ADMIN_MOBILE || "9999999999",
        email: process.env.INITIAL_ADMIN_EMAIL,
        username: String(
          process.env.INITIAL_ADMIN_USERNAME || "admin",
        ).toLowerCase(),
        passwordHash: await bcrypt.hash(process.env.INITIAL_ADMIN_PASSWORD, 12),
        role: "admin",
      });
    }
    await M.Settings.findOneAndUpdate(
      { key: "library" },
      { $setOnInsert: { key: "library" } },
      { upsert: true },
    );
    app.listen(port, () => {
      console.log(`API listening on ${port}`);
      startKeepAlive();
    });
  })
  .catch((err) => {
    console.error("Database connection failed:", err.message);
    process.exit(1);
  });
