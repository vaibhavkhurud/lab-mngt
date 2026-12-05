const { google } = require("googleapis");
const M = require("./models");
const crypto = require("crypto");
const CATEGORIES = [
  "payment_receipts",
  "refund_receipts",
  "monthly_reports",
  "database_backups",
];
function key() {
  const value = process.env.DRIVE_TOKEN_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(value))
    throw new Error(
      "Set DRIVE_TOKEN_ENCRYPTION_KEY to a random 32-byte hex key.",
    );
  return Buffer.from(value, "hex");
}
function seal(value) {
  const iv = crypto.randomBytes(12),
    cipher = crypto.createCipheriv("aes-256-gcm", key(), iv),
    encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [
    iv.toString("hex"),
    cipher.getAuthTag().toString("hex"),
    encrypted.toString("hex"),
  ].join(":");
}
function unseal(value) {
  const [iv, tag, data] = value.split(":");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(iv, "hex"),
  );
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "hex")),
    decipher.final(),
  ]).toString("utf8");
}
function oauth() {
  if (
    !process.env.GOOGLE_CLIENT_ID ||
    !process.env.GOOGLE_CLIENT_SECRET ||
    !process.env.GOOGLE_REDIRECT_URI
  )
    throw new Error("Google Drive OAuth is not configured on the server.");
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI,
  );
}
function getConsentUrl(state) {
  return oauth().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: ["https://www.googleapis.com/auth/drive.file", "openid", "email"],
    state,
  });
}
async function driveForAccount() {
  const account = await M.DriveCredential.findOne({ key: "primary" });
  if (!account)
    throw new Error("Connect a Google Drive account in Admin settings first.");
  const auth = oauth();
  auth.setCredentials({ refresh_token: unseal(account.refreshToken) });
  auth.on("tokens", async (tokens) => {
    if (tokens.refresh_token) {
      account.refreshToken = seal(tokens.refresh_token);
      await account.save();
    }
  });
  return { drive: google.drive({ version: "v3", auth }), account };
}
async function exchangeCode(code) {
  const auth = oauth();
  const { tokens } = await auth.getToken(code);
  if (!tokens.refresh_token)
    throw new Error(
      "Google did not return a refresh token. Revoke the app in your Google account and connect again.",
    );
  auth.setCredentials(tokens);
  const oauth2 = google.oauth2({ version: "v2", auth });
  const { data: profile } = await oauth2.userinfo.get();
  const drive = google.drive({ version: "v3", auth });
  const found = await drive.files.list({
    q: "name='Study_Library_Management' and mimeType='application/vnd.google-apps.folder' and trashed=false",
    fields: "files(id,name)",
    pageSize: 1,
    spaces: "drive",
  });
  let root = found.data.files?.[0];
  if (!root)
    root = (
      await drive.files.create({
        requestBody: {
          name: "Study_Library_Management",
          mimeType: "application/vnd.google-apps.folder",
        },
        fields: "id,name",
      })
    ).data;
  const folders = {};
  for (const name of CATEGORIES) {
    const existing = await drive.files.list({
      q: `name='${name}' and '${root.id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
      fields: "files(id,name)",
      pageSize: 1,
      spaces: "drive",
    });
    const folder =
      existing.data.files?.[0] ||
      (
        await drive.files.create({
          requestBody: {
            name,
            mimeType: "application/vnd.google-apps.folder",
            parents: [root.id],
          },
          fields: "id,name",
        })
      ).data;
    folders[name] = folder.id;
  }
  await M.DriveCredential.findOneAndUpdate(
    { key: "primary" },
    {
      key: "primary",
      refreshToken: seal(tokens.refresh_token),
      accountEmail: profile.email,
      rootFolderId: root.id,
      folders,
      connectedAt: new Date(),
    },
    { upsert: true, new: true },
  );
}
async function upload({
  category,
  fileName,
  mimeType = "application/pdf",
  buffer,
  uploadKey,
  payment,
}) {
  if (!CATEGORIES.includes(category))
    throw new Error("Unsupported Drive folder.");
  const existing = await M.DriveFile.findOne({ uploadKey });
  if (existing?.status === "uploaded") return existing;
  let record = existing;
  if (!record)
    record = await M.DriveFile.create({
      category,
      fileName,
      mimeType,
      uploadKey,
      payment,
      status: "failed",
      lastError: "Upload pending",
    });
  try {
    const { drive, account } = await driveForAccount();
    const prior = await drive.files.list({
      q: `name='${fileName.replace(/'/g, "\\'")}' and '${account.folders[category]}' in parents and trashed=false`,
      fields: "files(id,name,mimeType)",
      pageSize: 1,
      spaces: "drive",
    });
    const file =
      prior.data.files?.[0] ||
      (
        await drive.files.create({
          requestBody: {
            name: fileName,
            mimeType,
            parents: [account.folders[category]],
          },
          media: { mimeType, body: require("stream").Readable.from(buffer) },
          fields: "id,name,mimeType",
        })
      ).data;
    record.fileId = file.id;
    record.fileName = file.name;
    record.mimeType = file.mimeType || mimeType;
    record.status = "uploaded";
    record.lastError = undefined;
    record.uploadedAt = new Date();
    await record.save();
    return record;
  } catch (error) {
    record.lastError = String(error.message || error).slice(0, 500);
    await record.save();
    throw error;
  }
}
async function getFileStream(fileId) {
  const { drive } = await driveForAccount();
  return drive.files.get({ fileId, alt: "media" }, { responseType: "stream" });
}
module.exports = {
  CATEGORIES,
  getConsentUrl,
  exchangeCode,
  upload,
  getFileStream,
};
