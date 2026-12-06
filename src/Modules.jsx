import React, { useEffect, useState } from "react";
import {
  Activity,
  CalendarDays,
  Check,
  ChevronRight,
  Download,
  Mail,
  Phone,
  Plus,
  Save,
  Search,
  Settings,
  TrendingUp,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { ConfirmModal, FormModal } from "./Modal.jsx";

const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
export const key = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.getRandomValues === "function"
  ) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};
function PageHead({ eyebrow, title, subtitle }) {
  return (
    <div className="page-title">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      <p className="muted">{subtitle}</p>
    </div>
  );
}
function Message({ error, success }) {
  if (!error && !success) return null;
  return (
    <p className={error ? "form-error" : "module-success"}>
      {error || success}
    </p>
  );
}
function parseStudentCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((value) => value)) rows.push(row);
      row = []; cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((value) => value)) rows.push(row);
  if (!rows.length) throw new Error("The CSV file is empty.");
  const headers = rows.shift().map((header) => header.replace(/^\uFEFF/, "").trim().toLowerCase());
  const required = ["name", "mobile", "hall", "seat"];
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}.`);
  if (headers.length !== new Set(headers).size) throw new Error("The CSV has duplicate column names.");
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ""])));
}

export function EnquiriesModule({ api, onConvert, onNotify }) {
  const [rows, setRows] = useState([]),
    [form, setForm] = useState({
      name: "",
      mobile: "",
      email: "",
      hall: "A",
      notes: "",
      followUpAt: "",
    }),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  async function load() {
    try {
      setRows((await api.get("/enquiries")).data);
    } catch (e) {
      const msg = e.response?.data?.error || "Could not load enquiries.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function submit(e) {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      await api.post("/enquiries", {
        ...form,
        followUpAt: form.followUpAt || undefined,
      });
      setForm({
        name: "",
        mobile: "",
        email: "",
        hall: "A",
        notes: "",
        followUpAt: "",
      });
      setSuccess("Enquiry saved.");
      onNotify?.("Enquiry saved.");
      load();
    } catch (x) {
      const msg = x.response?.data?.error || "Could not save enquiry.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function status(id, value) {
    try {
      await api.patch(`/enquiries/${id}`, { status: value });
      onNotify?.("Enquiry status updated.");
      load();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not update enquiry.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  return (
    <>
      <PageHead
        eyebrow="COORDINATOR WORKFLOW"
        title="Enquiries"
        subtitle="Record a lead and convert it without retyping details."
      />
      <form className="module-card module-form" onSubmit={submit}>
        <h2>New enquiry</h2>
        <div className="module-grid">
          <label className="field">
            Student name
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="field">
            Mobile
            <input
              required
              inputMode="numeric"
              maxLength="10"
              value={form.mobile}
              onChange={(e) =>
                setForm({
                  ...form,
                  mobile: e.target.value.replace(/\D/g, "").slice(0, 10),
                })
              }
            />
          </label>
          <label className="field">
            Email (optional)
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </label>
          <label className="field">
            Interested hall
            <select
              value={form.hall}
              onChange={(e) => setForm({ ...form, hall: e.target.value })}
            >
              <option value="A">Hall A</option>
              <option value="B">Hall B</option>
            </select>
          </label>
          <label className="field">
            Follow-up date
            <input
              type="date"
              value={form.followUpAt}
              onChange={(e) => setForm({ ...form, followUpAt: e.target.value })}
            />
          </label>
          <label className="field module-wide">
            Notes
            <textarea
              rows="2"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
        </div>
        <Message error={error} success={success} />
        <button className="submit-button">
          <Plus size={18} /> Save enquiry
        </button>
      </form>
      <div className="module-list">
        {rows.map((r) => (
          <article className="module-card record-card" key={r._id}>
            <div className="record-main">
              <div className="student-avatar">
                {r.name.slice(0, 1).toUpperCase()}
              </div>
              <div className="student-info">
                <b>{r.name}</b>
                <small>
                  {r.mobile} · Hall {r.hall || "—"} · {r.status}
                </small>
                {r.notes && <small>{r.notes}</small>}
              </div>
            </div>
            {r.status === "Converted" ? (
              <span className="status-pill">Converted</span>
            ) : (
              <div className="record-actions">
                <button
                  className="small-button primary-small"
                  onClick={() => onConvert(r)}
                >
                  Convert to admission <ChevronRight size={15} />
                </button>
                <select
                  aria-label="Enquiry status"
                  value={r.status}
                  onChange={(e) => status(r._id, e.target.value)}
                >
                  <option>New</option>
                  <option>Follow-up</option>
                  <option>Not Interested</option>
                </select>
              </div>
            )}
          </article>
        ))}
      </div>
      {!rows.length && (
        <div className="empty-state">
          <b>No enquiries yet</b>
          <p>New leads appear here.</p>
        </div>
      )}
    </>
  );
}

export function ReservationsModule({ api, onChooseSeat, onConvert, onNotify }) {
  const [rows, setRows] = useState([]),
    [form, setForm] = useState({
      name: "",
      mobile: "",
      email: "",
      hall: "A",
      seat: "",
      advance: "",
      method: "Cash",
      transactionId: "",
    }),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [cancelTarget, setCancelTarget] = useState(null),
    [cancelBusy, setCancelBusy] = useState(false),
    [deleteTarget, setDeleteTarget] = useState(null),
    [deleteBusy, setDeleteBusy] = useState(false);
  async function load() {
    try {
      setRows((await api.get("/reservations")).data);
    } catch (e) {
      const msg = e.response?.data?.error || "Could not load reservations.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function submit(e) {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      await api.post("/reservations", form, {
        headers: { "Idempotency-Key": key() },
      });
      setForm({
        name: "",
        mobile: "",
        email: "",
        hall: "A",
        seat: "",
        advance: "",
        method: "Cash",
        transactionId: "",
      });
      setSuccess("Seat reserved and advance payment recorded.");
      onNotify?.("Seat reserved and advance payment recorded.");
      load();
    } catch (x) {
      const msg = x.response?.data?.error || "Reservation could not be saved.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function confirmCancel() {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      await api.post(`/reservations/${cancelTarget._id}/cancel`);
      setCancelTarget(null);
      onNotify?.("Reservation cancelled.");
      load();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not cancel reservation.";
      setError(msg);
      onNotify?.(msg, "error");
    } finally {
      setCancelBusy(false);
    }
  }
  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api.delete(`/reservations/${deleteTarget._id}`);
      setDeleteTarget(null);
      onNotify?.("Reservation removed. Its advance payment remains in payment history.");
      load();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not delete reservation.";
      setError(msg);
      onNotify?.(msg, "error");
    } finally {
      setDeleteBusy(false);
    }
  }
  return (
    <>
      <PageHead
        eyebrow="SEAT RESERVATION"
        title="Reservations"
        subtitle="Reserve a vacant seat after recording an advance."
      />
      <form className="module-card module-form" onSubmit={submit}>
        <h2>New reservation</h2>
        <div className="module-grid">
          <label className="field">
            Student name
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="field">
            Mobile
            <input
              required
              inputMode="numeric"
              maxLength="10"
              value={form.mobile}
              onChange={(e) =>
                setForm({
                  ...form,
                  mobile: e.target.value.replace(/\D/g, "").slice(0, 10),
                })
              }
            />
          </label>
          <label className="field">
            Email (optional)
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </label>
          <label className="field">
            Hall
            <select
              value={form.hall}
              onChange={(e) =>
                setForm({ ...form, hall: e.target.value, seat: "" })
              }
            >
              <option value="A">Hall A</option>
              <option value="B">Hall B</option>
            </select>
          </label>
          <div className="field module-wide">
            <span>Seat</span>
            <button
              type="button"
              className="seat-picker"
              onClick={() =>
                onChooseSeat(form.hall, (s) =>
                  setForm((f) => ({ ...f, seat: s.number })),
                )
              }
            >
              <b>{form.seat || "Choose vacant seat"}</b>
              <Search size={17} />
            </button>
          </div>
          <label className="field">
            Advance payment
            <input
              required
              type="number"
              min="1"
              inputMode="decimal"
              value={form.advance}
              onChange={(e) => setForm({ ...form, advance: e.target.value })}
            />
          </label>
          <label className="field">
            Payment method
            <select
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
            >
              <option>Cash</option>
              <option>UPI</option>
            </select>
          </label>
          {form.method === "UPI" && (
            <label className="field module-wide">
              UPI transaction ID
              <input
                required
                value={form.transactionId}
                onChange={(e) =>
                  setForm({ ...form, transactionId: e.target.value })
                }
              />
            </label>
          )}
        </div>
        <Message error={error} success={success} />
        <button className="submit-button">
          <Check size={18} /> Reserve seat
        </button>
      </form>
      <div className="module-list">
        {rows.map((r) => (
          <article className="module-card record-card" key={r._id}>
            <div className="record-main">
              <div className="seat-mini">
                {r.hall}
                {r.seat.replace(r.hall, "")}
              </div>
              <div className="student-info">
                <b>
                  {r.name} · {r.seat}
                </b>
                <small>
                  {r.mobile} · Advance {money(r.advance)} · {r.status}
                </small>
                <small>
                  Expires {new Date(r.expiresAt).toLocaleDateString("en-IN")}
                </small>
              </div>
            </div>
            {r.status === "reserved" && (
              <div className="record-actions">
                <button
                  className="small-button primary-small"
                  onClick={() => onConvert(r)}
                >
                  Complete admission
                </button>
                <button
                  className="small-button"
                  onClick={() => setCancelTarget(r)}
                >
                  Cancel
                </button>
              </div>
            )}
            <div className="record-actions">
              <button className="small-button" onClick={() => setDeleteTarget(r)}>
                Delete
              </button>
            </div>
          </article>
        ))}
      </div>
      <ConfirmModal
        open={!!cancelTarget}
        title="Cancel reservation"
        message={
          cancelTarget
            ? `Cancel the reservation for seat ${cancelTarget.seat}? Its advance remains recorded for review.`
            : ""
        }
        confirmText="Cancel reservation"
        danger
        busy={cancelBusy}
        onCancel={() => setCancelTarget(null)}
        onConfirm={confirmCancel}
      />
      <ConfirmModal
        open={!!deleteTarget}
        title="Delete reservation"
        message={
          deleteTarget
            ? `Remove ${deleteTarget.name}'s reservation for seat ${deleteTarget.seat}? The seat will be released if still reserved. The advance payment record will be kept.`
            : ""
        }
        confirmText="Delete reservation"
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </>
  );
}

export function AdminModule({ api, onNotify, isMaster = false }) {
  const today = new Date();
  const dateInput = (date) => {
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  };
  const [tab, setTab] = useState("Settings"),
    [settings, setSettings] = useState(null),
    [users, setUsers] = useState([]),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [form, setForm] = useState({
      name: "",
      mobile: "",
      email: "",
      username: "",
      password: "",
      shift: "First",
      role: "coordinator",
    }),
    [editUser, setEditUser] = useState(null),
    [resetUser, setResetUser] = useState(null),
    [modalError, setModalError] = useState(""),
    [modalBusy, setModalBusy] = useState(false),
    [exportFrom, setExportFrom] = useState(dateInput(new Date(today.getFullYear(), today.getMonth(), 1))),
    [exportTo, setExportTo] = useState(dateInput(today)),
    [exportBusy, setExportBusy] = useState(false),
    [exportError, setExportError] = useState(""),
    [importRows, setImportRows] = useState([]),
    [importFile, setImportFile] = useState(""),
    [importBusy, setImportBusy] = useState(false),
    [importError, setImportError] = useState(""),
    [importResult, setImportResult] = useState(null);
  async function load() {
    setError("");
    try {
      const [s, u] = await Promise.all([
        api.get("/settings"),
        api.get("/users"),
      ]);
      setSettings(s.data);
      setUsers(u.data);
    } catch (e) {
      const msg = e.response?.data?.error || "Could not load admin settings.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function save(e) {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      const { data: r } = await api.put("/settings", settings);
      setSettings(r.settings);
      setSuccess("Settings saved.");
      onNotify?.("Settings saved.");
    } catch (e) {
      const msg = e.response?.data?.error || "Could not save settings.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function create(e) {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      await api.post("/users", form);
      const createdRole = form.role;
      setForm({
        name: "",
        mobile: "",
        email: "",
        username: "",
        password: "",
        shift: "First",
        role: "coordinator",
      });
      setSuccess(`${createdRole === "admin" ? "Admin" : "Coordinator"} created.`);
      onNotify?.(`${createdRole === "admin" ? "Admin" : "Coordinator"} account created.`);
      load();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not create account.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function saveEdit(values) {
    if (!editUser) return;
    setModalBusy(true);
    setModalError("");
    try {
      await api.patch(`/users/${editUser._id}`, {
        name: values.name.trim(),
        mobile: values.mobile.trim(),
        email: values.email.trim(),
        shift: values.shift,
      });
      setEditUser(null);
      setSuccess("Coordinator profile updated.");
      onNotify?.("Coordinator profile updated.");
      load();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not update coordinator.";
      setModalError(msg);
      onNotify?.(msg, "error");
    } finally {
      setModalBusy(false);
    }
  }
  async function toggle(u) {
    try {
      await api.patch(`/users/${u._id}`, { active: !u.active });
      onNotify?.(
        u.active ? "Coordinator deactivated." : "Coordinator activated.",
      );
      load();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not update coordinator.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function saveReset(values) {
    if (!resetUser) return;
    setModalBusy(true);
    setModalError("");
    try {
      await api.post(`/users/${resetUser._id}/reset-password`, {
        password: values.password,
      });
      setResetUser(null);
      setSuccess("Coordinator password reset.");
      onNotify?.("Coordinator password reset.");
    } catch (e) {
      const msg = e.response?.data?.error || "Could not reset password.";
      setModalError(msg);
      onNotify?.(msg, "error");
    } finally {
      setModalBusy(false);
    }
  }
  async function exportData(e) {
    e.preventDefault();
    setExportBusy(true);
    setExportError("");
    try {
      const { data: file } = await api.get("/admin/export", {
        params: { from: exportFrom, to: exportTo },
        responseType: "blob",
      });
      if (!file.type.includes("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        throw new Error("The backend is serving an older export format. Restart or redeploy the backend, then try again.");
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `study-library-export_${exportFrom}_${exportTo}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      onNotify?.("Library export downloaded.");
    } catch (e) {
      let message = e.response?.data?.error || (e.message?.startsWith("The backend is serving") ? e.message : null);
      if (!message && e.response?.data instanceof Blob) {
        try {
          message = JSON.parse(await e.response.data.text()).error;
        } catch {
          message = "Could not download the library export.";
        }
      }
      setExportError(message || "Could not download the library export.");
    } finally {
      setExportBusy(false);
    }
  }
  async function readImportFile(event) {
    const file = event.target.files?.[0];
    setImportRows([]);
    setImportResult(null);
    setImportError("");
    setImportFile(file?.name || "");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setImportError("Choose a CSV file. Download the template if needed.");
      return;
    }
    try {
      const rows = parseStudentCsv(await file.text());
      if (rows.length > 500) throw new Error("Import up to 500 students per file.");
      setImportRows(rows);
    } catch (e) {
      setImportError(e.message || "Could not read this CSV file.");
    }
  }
  function downloadImportTemplate() {
    const csv = "name,mobile,email,address,note,hall,seat,membershipStart,membershipEnd,depositBalance\n" +
      "Asha Patil,9876543210,asha@example.com,,Legacy student,A,A01,2026-01-10,2026-02-10,0\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "student-import-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  async function importStudents(e) {
    e.preventDefault();
    if (!isMaster || !importRows.length) return;
    setImportBusy(true);
    setImportError("");
    setImportResult(null);
    try {
      const { data } = await api.post("/admin/students/import", { students: importRows });
      setImportResult(data);
      setImportRows([]);
      setImportFile("");
      onNotify?.(`Imported ${data.imported} students without creating payment receipts.`);
    } catch (e) {
      setImportError(e.response?.data?.error || "Could not import students.");
    } finally {
      setImportBusy(false);
    }
  }
  return (
    <>
      <PageHead
        eyebrow="ADMINISTRATION"
        title="Admin tools"
        subtitle="Configure fees, accounts, and operational access."
      />
      <div className="filter-chips admin-tabs">
        {["Settings", isMaster ? "Users" : "Coordinators", "Export", ...(isMaster ? ["Import Students"] : [])].map((t) => (
          <button
            key={t}
            className={tab === t ? "selected" : ""}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "Settings" && settings && (
        <form className="module-card module-form" onSubmit={save}>
          <h2>Library settings</h2>
          <div className="module-grid">
            <label className="field module-wide">
              Library name
              <input
                value={settings.libraryName || ""}
                onChange={(e) =>
                  setSettings({ ...settings, libraryName: e.target.value })
                }
              />
            </label>
            <label className="field">
              Hall A monthly fee
              <input
                type="number"
                min="0"
                value={settings.hallAFee || 0}
                onChange={(e) =>
                  setSettings({ ...settings, hallAFee: Number(e.target.value) })
                }
              />
            </label>
            <label className="field">
              Hall B monthly fee
              <input
                type="number"
                min="0"
                value={settings.hallBFee || 0}
                onChange={(e) =>
                  setSettings({ ...settings, hallBFee: Number(e.target.value) })
                }
              />
            </label>
            <label className="field">
              Fixed security deposit
              <input
                type="number"
                min="0"
                value={settings.securityDeposit || 0}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    securityDeposit: Number(e.target.value),
                  })
                }
              />
            </label>
            <label className="field">
              Reservation expiry (days)
              <input
                type="number"
                min="1"
                value={settings.reservationExpiryDays || 1}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    reservationExpiryDays: Number(e.target.value),
                  })
                }
              />
            </label>
          </div>
          <Message error={error} success={success} />
          <button className="submit-button">
            <Save size={18} /> Save settings
          </button>
        </form>
      )}
      {tab === (isMaster ? "Users" : "Coordinators") && (
        <>
          <form className="module-card module-form" onSubmit={create}>
            <h2>{isMaster ? "Add admin or coordinator" : "Add coordinator"}</h2>
            <div className="module-grid">
              {isMaster && (
                <label className="field">
                  Account role
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                  >
                    <option value="coordinator">Coordinator</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
              )}
              <label className="field">
                Full name
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="field">
                Mobile
                <input
                  required
                  inputMode="numeric"
                  maxLength="10"
                  value={form.mobile}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      mobile: e.target.value.replace(/\D/g, "").slice(0, 10),
                    })
                  }
                />
              </label>
              <label className="field">
                Email
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </label>
              <label className="field">
                Username
                <input
                  required
                  value={form.username}
                  onChange={(e) =>
                    setForm({ ...form, username: e.target.value })
                  }
                />
              </label>
              <label className="field">
                Temporary password
                <input
                  type="password"
                  minLength="10"
                  required
                  value={form.password}
                  onChange={(e) =>
                    setForm({ ...form, password: e.target.value })
                  }
                />
              </label>
              {form.role === "coordinator" && (
                <label className="field">
                  Shift
                  <select
                    value={form.shift}
                    onChange={(e) => setForm({ ...form, shift: e.target.value })}
                  >
                    <option>First</option>
                    <option>Second</option>
                    <option>Third</option>
                  </select>
                </label>
              )}
            </div>
            <Message error={error} success={success} />
            <button className="submit-button">
              <Plus size={18} /> Create account
            </button>
          </form>
          <div className="module-list">
            {users
              .filter((u) => isMaster ? u.username !== "info@sarvontech.in" : u.role === "coordinator")
              .map((u) => (
                <article className="module-card record-card" key={u._id}>
                  <div className="record-main">
                    <div className="student-avatar">
                      <Users size={17} />
                    </div>
                    <div className="student-info">
                      <b>{u.name}</b>
                      <small>
                        {u.username} · {isMaster ? `${u.role} · ` : `${u.shift || "No shift"} · `}
                        {u.active ? "Active" : "Inactive"}
                      </small>
                    </div>
                  </div>
                  <div className="record-actions">
                    <button
                      className="small-button"
                      onClick={() => {
                        setModalError("");
                        setEditUser(u);
                      }}
                    >
                      Edit profile
                    </button>
                    <button
                      className="small-button"
                      onClick={() => {
                        setModalError("");
                        setResetUser(u);
                      }}
                    >
                      Reset password
                    </button>
                    <button className="small-button" onClick={() => toggle(u)}>
                      {u.active ? "Deactivate" : "Activate"}
                    </button>
                  </div>
                </article>
              ))}
          </div>
        </>
      )}
      {tab === "Export" && (
        <section className="module-card module-form export-card">
          <p className="eyebrow">ADMIN DATA EXPORT</p>
          <h2>Download library workbook</h2>
          <p className="muted">
            Choose a date range, then download one Excel-compatible file with student details, the current seat matrix, and payment records.
          </p>
          <form className="report-filter" onSubmit={exportData}>
            <label className="field">
              From
              <input type="date" required value={exportFrom} max={exportTo} onChange={(e) => setExportFrom(e.target.value)} />
            </label>
            <label className="field">
              To
              <input type="date" required value={exportTo} min={exportFrom} onChange={(e) => setExportTo(e.target.value)} />
            </label>
            <p className="export-scope">Students admitted and payments recorded in this range are included. Seat matrix shows the current seat status.</p>
            {exportError && <p className="form-error export-error">{exportError}</p>}
            <button className="submit-button" disabled={exportBusy}>
              <Download size={18} /> {exportBusy ? "Preparing workbook…" : "Download all data"}
            </button>
          </form>
        </section>
      )}
      {isMaster && tab === "Import Students" && (
        <section className="module-card module-form export-card">
          <p className="eyebrow">MASTER ONLY</p>
          <h2>Import existing students</h2>
          <p className="muted">Upload a CSV with student details and seat assignments. Imported students get generated student IDs and membership records; no payments or receipts are created or emailed.</p>
          <div className="filter-chips">
            <button type="button" onClick={downloadImportTemplate}><Download size={15} /> Download CSV template</button>
          </div>
          <form className="report-filter" onSubmit={importStudents}>
            <label className="field module-wide">
              Student CSV file
              <input type="file" accept=".csv,text/csv" onChange={readImportFile} />
            </label>
            {importFile && <p className="export-scope">{importFile}{importRows.length ? ` · ${importRows.length} students ready` : ""}</p>}
            {importRows.length > 0 && <div className="import-preview"><b>Preview</b><ul>{importRows.slice(0, 5).map((row, index) => <li key={`${row.mobile}-${index}`}>{row.name || "Unnamed"} · {row.mobile || "No mobile"} · Hall {row.hall || "?"}, Seat {row.seat || "?"}</li>)}</ul>{importRows.length > 5 && <small>Showing first 5 of {importRows.length} rows.</small>}</div>}
            <p className="export-scope">Required columns: name, mobile, hall, seat. Optional: email, address, note, membershipStart, membershipEnd, depositBalance. Use YYYY-MM-DD dates. The seat must be vacant in the seat matrix.</p>
            {importError && <p className="form-error export-error">{importError}</p>}
            <button className="submit-button" disabled={importBusy || !importRows.length}>
              {importBusy ? "Importing students…" : `Import ${importRows.length || "students"} without receipts`}
            </button>
          </form>
          {importResult && <div className="import-result">
            <b>{importResult.imported} imported</b>
            {importResult.errors?.length > 0 && <>
              <p>{importResult.errors.length} rows need correction:</p>
              <ul>{importResult.errors.map((item) => <li key={`${item.row}-${item.error}`}>Row {item.row}{item.name ? ` · ${item.name}` : ""}: {item.error}</li>)}</ul>
            </>}
          </div>}
        </section>
      )}
      <FormModal
        open={!!editUser}
        eyebrow={editUser?.role === "admin" ? "ADMIN" : "COORDINATOR"}
        title="Edit user profile"
        subtitle={editUser ? `@${editUser.username}` : ""}
        fields={
          editUser
            ? [
                {
                  name: "name",
                  label: "Full name",
                  value: editUser.name,
                  required: true,
                  autoFocus: true,
                },
                {
                  name: "mobile",
                  label: "10-digit mobile number",
                  value: editUser.mobile,
                  inputMode: "numeric",
                  maxLength: 10,
                  digitsOnly: true,
                  required: true,
                  pattern: /^\d{10}$/,
                  patternError: "Enter a valid 10-digit mobile number.",
                },
                {
                  name: "email",
                  label: "Email address (optional)",
                  type: "email",
                  value: editUser.email || "",
                },
                ...(editUser.role === "coordinator"
                  ? [{
                      name: "shift",
                      label: "Shift",
                      type: "select",
                      value: editUser.shift || "First",
                      options: ["First", "Second", "Third"],
                    }]
                  : []),
              ]
            : []
        }
        submitText="Save changes"
        error={modalError}
        busy={modalBusy}
        onCancel={() => setEditUser(null)}
        onSubmit={saveEdit}
      />
      <FormModal
        open={!!resetUser}
        eyebrow="SECURITY"
        title="Reset password"
        subtitle={
          resetUser ? `Set a new temporary password for ${resetUser.name}` : ""
        }
        fields={[
          {
            name: "password",
            label: "New password (minimum 10 characters)",
            type: "password",
            value: "",
            required: true,
            minLength: 10,
            autoFocus: true,
          },
        ]}
        submitText="Reset password"
        error={modalError}
        busy={modalBusy}
        onCancel={() => setResetUser(null)}
        onSubmit={saveReset}
      />
    </>
  );
}

export function ReportsModule({ api }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [from, setFrom] = useState(
      new Date(new Date().getFullYear(), new Date().getMonth(), 1)
        .toISOString()
        .slice(0, 10),
    ),
    [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  async function load(e) {
    e?.preventDefault();
    setError("");
    try {
      setData(
        (await api.get("/reports/financial", { params: { from, to } })).data,
      );
    } catch (x) {
      setError(x.response?.data?.error || "Could not load financial report.");
    }
  }
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <PageHead
        eyebrow="ADMIN ONLY"
        title="Financial reports"
        subtitle="Deposits and refunds are shown separately from collections."
      />
      <form className="module-card report-filter" onSubmit={load}>
        <label className="field">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="field">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <button className="small-button primary-small">Apply dates</button>
      </form>
      <Message error={error} />
      {data && (
        <>
          <div className="report-grid">
            <Stat label="Operational collections" value={money(data.revenue)} />
            <Stat label="Cash" value={money(data.cash)} />
            <Stat label="UPI" value={money(data.upi)} />
            <Stat
              label="Deposits collected"
              value={money(data.depositCollected)}
            />
            <Stat label="Deposit refunds" value={money(data.depositRefunds)} />
            <Stat label="New admissions" value={data.newAdmissions} />
            <Stat label="Renewals" value={data.renewals} />
          </div>
          <div className="module-card report-breakdown">
            <h2>By coordinator</h2>
            {Object.entries(data.byCoordinator || {}).map(([name, amount]) => (
              <div className="report-row" key={name}>
                <span>{name}</span>
                <b>{money(amount)}</b>
              </div>
            ))}
          </div>
          <div className="module-card report-breakdown">
            <h2>By hall</h2>
            {Object.entries(data.byHall || {}).map(([name, amount]) => (
              <div className="report-row" key={name}>
                <span>Hall {name}</span>
                <b>{money(amount)}</b>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export function PaymentDashboardModule({ api, onReceipt }) {
  const dateValue = (date) => {
    const offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
  };
  const now = new Date();
  const [from, setFrom] = useState(dateValue(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(dateValue(now));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load(e) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      setData((await api.get("/reports/payment-dashboard", { params: { from, to } })).data);
    } catch (x) {
      setError(x.response?.data?.error || "Could not load payment dashboard.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { load(); }, []);
  const bars = data?.trend || [];
  const maxBar = Math.max(1, ...bars.map((item) => item.amount));
  const studentPayments = data?.studentPayments;
  const paidCount = studentPayments?.paid;
  const remainingCount = studentPayments?.remaining;
  const totalStudentCount = studentPayments?.total;
  const paidPercent = totalStudentCount ? paidCount / totalStudentCount * 100 : 0;
  return (
    <>
      <PageHead eyebrow="PAYMENTS OVERVIEW" title="Earnings dashboard" subtitle="Track collections, enrollment income, and monthly fees." />
      <div className="earning-highlight">
        <div><span className="earning-icon"><TrendingUp size={18}/></span><small>Selected period earnings</small><b>{money(data?.range?.total)}</b><span className="earning-net">Net after refunds: {money(data?.range?.net)}</span></div>
        <span className="earning-period">{data?.range?.transactionCount || 0} transactions</span>
      </div>
      <div className="earning-overview-grid">
        <article className="earning-card today"><small><CalendarDays size={14}/> Today</small><b>{money(data?.today?.total)}</b><span>Deposits {money(data?.today?.deposit)} · Monthly fees {money(data?.today?.monthlyFees)}</span></article>
        <article className="earning-card month"><small><TrendingUp size={14}/> This month</small><b>{money(data?.month?.total)}</b><span>Deposits {money(data?.month?.deposit)} · Monthly fees {money(data?.month?.monthlyFees)}</span></article>
      </div>
      <form className="module-card report-filter earning-filter" onSubmit={load}>
        <label className="field">From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)}/></label>
        <label className="field">To<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)}/></label>
        <button className="small-button primary-small" disabled={busy}>{busy ? "Loading…" : "Apply dates"}</button>
      </form>
      <Message error={error}/>
      {data && <>
        <section className="earning-breakdown-grid">
          <article className="module-card earning-breakdown"><small>New enrollment earning</small><b>{money(data.range.newEnrollment)}</b><i className="breakdown-bar enroll" style={{width:`${data.range.total ? Math.min(100, data.range.newEnrollment / data.range.total * 100) : 0}%`}}/></article>
          <article className="module-card earning-breakdown"><small>Existing student earning</small><b>{money(data.range.existingStudents)}</b><i className="breakdown-bar existing" style={{width:`${data.range.total ? Math.min(100, data.range.existingStudents / data.range.total * 100) : 0}%`}}/></article>
          <article className="module-card earning-breakdown"><small>Security deposits</small><b>{money(data.range.deposit)}</b><i className="breakdown-bar deposit" style={{width:`${data.range.total + data.range.deposit ? Math.min(100, data.range.deposit / (data.range.total + data.range.deposit) * 100) : 0}%`}}/></article>
          <article className="module-card earning-breakdown"><small>Monthly fees</small><b>{money(data.range.monthlyFees)}</b><i className="breakdown-bar monthly" style={{width:`${data.range.total ? Math.min(100, data.range.monthlyFees / data.range.total * 100) : 0}%`}}/></article>
        </section>
        <section className="module-card student-payment-chart">
          <div className="earning-chart-heading"><div><h2>Student payment status</h2><p>Active students with a payment in this date range</p></div></div>
          <div className="student-pie-layout">
            <div className={`student-pie ${studentPayments ? "" : "unavailable"}`} role="img" aria-label={studentPayments ? `${paidCount} paid, ${remainingCount} remaining` : "Student payment counts unavailable"} style={{background:studentPayments ? `conic-gradient(#258760 0 ${paidPercent}%, #e8edf0 0 100%)` : "#e8edf0"}}>
              <div><b>{studentPayments ? `${Math.round(paidPercent)}%` : "—"}</b><small>paid</small></div>
            </div>
            <div className="student-pie-legend">
              <div><i className="paid-dot"/><span>Paid in selected dates</span><b>{studentPayments ? paidCount : "—"}</b></div>
              <div><i className="remaining-dot"/><span>Remaining without payment</span><b>{studentPayments ? remainingCount : "—"}</b></div>
              <small>{studentPayments ? `Out of ${totalStudentCount} active students` : "Restart the backend to load student counts."}</small>
            </div>
          </div>
        </section>
        <section className="module-card earning-chart">
          <div className="earning-chart-heading"><div><h2>Daily earnings</h2><p>Operational earnings, deposits excluded</p></div><strong>{money(data.range.total)}</strong></div>
          {bars.length ? <div className="earning-bars" role="img" aria-label="Daily earnings bar chart">{bars.map((item) => <div className="earning-bar-column" key={item.date} title={`${item.date}: ${money(item.amount)}`}><b>{money(item.amount)}</b><i style={{height:`${Math.max(5, item.amount / maxBar * 100)}%`}}/><small>{item.date.slice(5)}</small></div>)}</div> : <div className="empty-state">No earnings in this date range.</div>}
        </section>
        <section className="module-card earning-transactions"><div className="earning-chart-heading"><div><h2>Transactions</h2><p>Latest 100 in the selected period</p></div></div>
          {data.transactions.length ? <div className="earning-table-wrap"><table className="earning-table"><thead><tr><th>Date</th><th>Student</th><th>Type</th><th>Method</th><th className="amount-cell">Amount</th><th></th></tr></thead><tbody>{data.transactions.map((row) => <tr key={row.id}><td>{new Date(row.date).toLocaleDateString("en-IN", {day:"numeric",month:"short"})}</td><td><b>{row.name}</b><small>{row.studentId || row.receipt}</small></td><td><span className={`payment-type ${row.type}`}>{row.type}</span></td><td>{row.method}</td><td className="amount-cell">{money(row.amount)}</td><td><button className="small-button" onClick={() => onReceipt?.({...row, date:row.date})}>Receipt</button></td></tr>)}</tbody></table></div> : <div className="empty-state">No transactions in this date range.</div>}
        </section>
      </>}
    </>
  );
}
function Stat({ label, value }) {
  return (
    <div className="stat-card">
      <span className="stat-icon green-bg">
        <Wallet size={17} />
      </span>
      <b>{value}</b>
      <small>{label}</small>
    </div>
  );
}

export function ActivityModule({ api, isMaster = false, onNotify }) {
  const [rows, setRows] = useState([]),
    [error, setError] = useState(""),
    [deleteTarget, setDeleteTarget] = useState(null),
    [deleteBusy, setDeleteBusy] = useState(false);
  async function removeActivity() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      if (deleteTarget === "all") {
        const { data } = await api.delete("/activities");
        setRows([]);
        onNotify?.(`${data.deleted} activity logs deleted.`);
      } else {
        await api.delete(`/activities/${deleteTarget._id}`);
        setRows((current) => current.filter((row) => row._id !== deleteTarget._id));
        onNotify?.("Activity log deleted.");
      }
      setDeleteTarget(null);
    } catch (e) {
      const msg = e.response?.data?.error || "Could not delete activity logs.";
      setError(msg);
      onNotify?.(msg, "error");
    } finally {
      setDeleteBusy(false);
    }
  }
  useEffect(() => {
    api
      .get("/activities")
      .then((r) => setRows(r.data))
      .catch((e) =>
        setError(e.response?.data?.error || "Could not load activity history."),
      );
  }, []);
  return (
    <>
      <PageHead
        eyebrow="AUDIT HISTORY"
        title="Activity"
        subtitle="Successful library operations recorded by the server."
      />
      <Message error={error} />
      {isMaster && rows.length > 0 && <div className="activity-master-actions"><button className="small-button activity-delete" onClick={() => setDeleteTarget("all")}>Clear all activity logs</button></div>}
      <div className="module-list">
        {rows.map((r) => (
          <article className="module-card activity-record" key={r._id}>
            <span className="stat-icon blue">
              <Activity size={17} />
            </span>
            <div className="activity-record-info">
              <b>{r.description}</b>
              <small>
                {r.user?.name || "User"} ·{" "}
                {new Date(r.createdAt).toLocaleString("en-IN")}
              </small>
            </div>
            {isMaster && <button className="small-button activity-delete" onClick={() => setDeleteTarget(r)}>Delete</button>}
          </article>
        ))}
      </div>
      {!rows.length && !error && (
        <div className="empty-state">
          <b>No activity recorded yet</b>
        </div>
      )}
      <ConfirmModal
        open={!!deleteTarget}
        title={deleteTarget === "all" ? "Clear activity logs" : "Delete activity log"}
        message={deleteTarget === "all" ? "Permanently delete all activity log entries? This cannot be undone." : "Permanently delete this activity log entry? This cannot be undone."}
        confirmText={deleteTarget === "all" ? "Clear all logs" : "Delete log"}
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={removeActivity}
      />
    </>
  );
}

export function StudentActionSheet({
  api,
  role,
  student,
  onClose,
  onRefresh,
  onChooseSeat,
  settings,
  onNotify,
  onReceipt,
}) {
  const studentKey = student.mongoId || student.id;
  const [history, setHistory] = useState(null),
    [renewHall, setRenewHall] = useState(student.hall),
    [renewSeat, setRenewSeat] = useState(student.seat),
    [chooseRenewSeat, setChooseRenewSeat] = useState(false),
    [renewDate, setRenewDate] = useState(() => {
      const today = new Date();
      return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    }),
    [renewAmount, setRenewAmount] = useState(String(student.hall === "A" ? settings.fees.A : settings.fees.B)),
    [renewNote, setRenewNote] = useState(""),
    [renewKey] = useState(key),
    [leaveKey] = useState(key),
    [mode, setMode] = useState("profile"),
    [error, setError] = useState(""),
    [pendingFee, setPendingFee] = useState("0"),
    [damage, setDamage] = useState("0"),
    [reason, setReason] = useState(""),
    [method, setMethod] = useState("Cash"),
    [transactionId, setTransactionId] = useState(""),
    [payAmount, setPayAmount] = useState(""),
    [payPurpose, setPayPurpose] = useState("Other payment"),
    [payKey] = useState(key),
    [cancelMembershipId, setCancelMembershipId] = useState(null),
    [cancelBusy, setCancelBusy] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false),
    [deleteBusy, setDeleteBusy] = useState(false);
  useEffect(() => {
    api
      .get(`/students/${studentKey}/history`)
      .then((r) => setHistory(r.data))
      .catch((e) => {
        const msg =
          e.response?.data?.error || "Could not load student history.";
        setError(msg);
        onNotify?.(msg, "error");
      });
  }, [studentKey]);
  async function renew() {
    setError("");
    const hall = chooseRenewSeat ? renewHall : student.hall;
    const seat = chooseRenewSeat ? renewSeat : student.seat;
    const fee = Number(renewAmount);
    try {
      const { data: result } = await api.post(
        `/students/${studentKey}/renew`,
        { fee, hall, seat, method, transactionId, startDate: renewDate, note: renewNote },
        { headers: { "Idempotency-Key": renewKey } },
      );
      onRefresh();
      if (result.payment) {
        await onReceipt?.({
          id: result.payment._id,
          receipt: result.payment.receiptNumber,
          name: student.name,
          amount: result.payment.amount,
          type: result.payment.type,
          method: result.payment.method,
          date: result.payment.createdAt,
        });
      }
      if (result.emailStatus === "sent") onNotify?.(`Renewal successful. Receipt emailed to ${student.email}.`);
      else if (result.emailStatus === "failed") onNotify?.("Renewal succeeded, but the receipt email failed. You can retry it from the payment receipt.", "error");
      else if (result.emailStatus === "queued") onNotify?.(`Renewal successful. Receipt email queued for ${student.email}.`);
      else if (result.emailStatus === "skipped_not_configured") onNotify?.("Renewal succeeded, but email delivery is not configured on the server.", "error");
      else if (result.emailStatus === "pending") onNotify?.("Renewal successful. Receipt email is still pending; you can retry it from the payment receipt.", "error");
      else onNotify?.("Renewal successful. No student email address is saved; the receipt is ready to share.");
      onClose();
    } catch (e) {
      const msg = e.response?.data?.error || "Renewal failed.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function recordPayment() {
    setError("");
    try {
      await api.post(
        "/students/" + studentKey + "/payments",
        {
          amount: Number(payAmount),
          description: payPurpose,
          method,
          transactionId,
        },
        { headers: { "Idempotency-Key": payKey } },
      );
      onRefresh();
      onClose();
    } catch (e) {
      const msg = e.response?.data?.error || "Payment could not be recorded.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function leave() {
    setError("");
    try {
      await api.post(
        `/students/${studentKey}/leave`,
        {
          pendingFee: Number(pendingFee),
          deductions: [{ amount: Number(damage), reason }],
          method,
          transactionId,
        },
        { headers: { "Idempotency-Key": leaveKey } },
      );
      onRefresh();
      onClose();
    } catch (e) {
      const msg =
        e.response?.data?.error || "Student leaving could not be completed.";
      setError(msg);
      onNotify?.(msg, "error");
    }
  }
  async function confirmCancelMembership() {
    if (!cancelMembershipId) return;
    setCancelBusy(true);
    try {
      await api.post(`/memberships/${cancelMembershipId}/cancel`, {
        reason: "Cancelled by coordinator",
      });
      setCancelMembershipId(null);
      await onRefresh();
      onClose();
    } catch (e) {
      const msg = e.response?.data?.error || "Membership cancellation failed.";
      setError(msg);
      onNotify?.(msg, "error");
      setCancelMembershipId(null);
    } finally {
      setCancelBusy(false);
    }
  }
  async function confirmDeleteStudent() {
    setDeleteBusy(true);
    setError("");
    try {
      await api.delete(`/students/${studentKey}`);
      setConfirmDelete(false);
      await onRefresh();
      onClose();
    } catch (e) {
      const msg = e.response?.data?.error || "Could not delete student.";
      setError(msg);
      onNotify?.(msg, "error");
      setConfirmDelete(false);
    } finally {
      setDeleteBusy(false);
    }
  }
  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <section className="sheet student-detail-sheet">
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div>
            <p className="eyebrow">STUDENT PROFILE</p>
            <h2>{student.name}</h2>
            <p className="muted">
              {student.id} ·{" "}
              <a className="phone-link-inline" href={`tel:${student.mobile}`}>
                {student.mobile}
              </a>{" "}
              · Hall {student.hall} · Seat {student.seat}
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="filter-chips">
          {[
            ["profile", "Profile"],
            ["payment", "Payment"],
            ["renew", "Renew"],
            ["change", "Seat change"],
            ["leave", "Student leaving"],
          ].map(([m, t]) => (
            <button
              key={m}
              className={mode === m ? "selected" : ""}
              onClick={() => setMode(m)}
            >
              {t}
            </button>
          ))}
        </div>
        {mode === "profile" && (
          <div className="module-list">
            {(() => {
              const p = history?.student || student;
              return (
                <article className="module-card student-info-card">
                  <div className="info-grid">
                    <div>
                      <small>Full name</small>
                      <b>{p.name}</b>
                    </div>
                    <div>
                      <small>Student ID</small>
                      <b>{p.studentId || student.id}</b>
                    </div>
                    <div>
                      <small>Mobile number</small>
                      <a className="phone-link" href={`tel:${p.mobile}`}>
                        <Phone size={14} />
                        {p.mobile}
                      </a>
                    </div>
                    <div>
                      <small>Email</small>
                      {p.email ? (
                        <a className="email-link" href={`mailto:${p.email}`}>
                          <Mail size={14} />
                          {p.email}
                        </a>
                      ) : (
                        <b>Not provided</b>
                      )}
                    </div>
                    <div>
                      <small>Allocated Hall</small>
                      <b>Hall {p.hall}</b>
                    </div>
                    <div>
                      <small>Seat No.</small>
                      <b>{p.seat}</b>
                    </div>
                    <div>
                      <small>Status</small>
                      <b>{p.status === "active" ? "Active" : "Left"}</b>
                    </div>
                    <div>
                      <small>Security deposit</small>
                      <b>{money(p.depositBalance)}</b>
                    </div>
                    {p.note && (
                      <div className="info-wide">
                        <small>Note</small>
                        <b>{p.note}</b>
                      </div>
                    )}
                  </div>
                </article>
              );
            })()}
            {role === "admin" && (
              <button
                type="button"
                className="small-button"
                onClick={() => setConfirmDelete(true)}
              >
                Delete student
              </button>
            )}
            {history?.memberships?.map((m) => (
              <article className="module-card activity-record" key={m._id}>
                <div>
                  <b>Membership · {money(m.fee)}</b>
                  <small>
                    {new Date(m.start).toLocaleDateString("en-IN")} –{" "}
                    {new Date(m.end).toLocaleDateString("en-IN")} · {m.status}
                  </small>
                </div>
                {m.status === "active" && (
                  <button
                    className="small-button"
                    onClick={() => setCancelMembershipId(m._id)}
                  >
                    Cancel membership
                  </button>
                )}
              </article>
            ))}
            {history?.payments?.map((p) => (
              <article className="module-card activity-record" key={p._id}>
                <div>
                  <b>
                    {p.type} · {money(p.amount)}
                  </b>
                  <small>
                    {p.receiptNumber} · {p.method} ·{" "}
                    {new Date(p.createdAt).toLocaleDateString("en-IN")}
                  </small>
                </div>
              </article>
            ))}
          </div>
        )}
        {mode === "payment" && (
          <>
           
            <div className="module-card module-form">
              <h3>Record a payment</h3>
              <label className="field">
                Amount
                <input
                  required
                  type="number"
                  min="0.01"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                />
              </label>
              <label className="field">
                Payment purpose
                <input
                  value={payPurpose}
                  onChange={(e) => setPayPurpose(e.target.value)}
                  maxLength="300"
                />
              </label>
              <PaymentFields
                method={method}
                setMethod={setMethod}
                transactionId={transactionId}
                setTransactionId={setTransactionId}
              />
              <button className="submit-button" onClick={recordPayment}>
                Record payment
              </button>
            </div>
             <section className="module-card student-payment-history">
              <div className="payment-history-heading">
                <div>
                  <h3>Payment receipts</h3>
                  <small>{history?.payments?.length || 0} recorded payments</small>
                </div>
              </div>
              {history?.payments?.length ? (
                <div className="student-receipt-list">
                  {history.payments.map((payment) => (
                    <article className="student-receipt-row" key={payment._id}>
                      <div className="student-receipt-info">
                        <b>{money(payment.amount)} <span>{payment.type}</span></b>
                        <small>{payment.receiptNumber} · {payment.method} · {new Date(payment.createdAt).toLocaleDateString("en-IN")}</small>
                      </div>
                      <button
                        type="button"
                        className="small-button"
                        onClick={() => onReceipt?.({
                          id: payment._id,
                          receipt: payment.receiptNumber,
                          name: student.name,
                          amount: payment.amount,
                          type: payment.type,
                          method: payment.method,
                          date: payment.createdAt,
                        })}
                      >
                        View receipt
                      </button>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state student-payment-empty">
                  <b>{history ? "No payments recorded" : "Loading payment history…"}</b>
                  {history && <p>Receipts for this student will appear here.</p>}
                </div>
              )}
            </section>
          </>
        )}
        {mode === "renew" && (
          <div className="module-card module-form">
            <p>
              Suggested fee:{" "}
              {money((chooseRenewSeat ? renewHall : student.hall) === "A" ? settings.fees.A : settings.fees.B)} ·
              Deposit is not collected again.
            </p>
            <label className="field">
              Renewal amount
              <input type="number" min="0" step="0.01" inputMode="decimal" value={renewAmount} onChange={(event) => setRenewAmount(event.target.value)} required />
            </label>
            <label className="field">
              Renewal start date
              <input type="date" value={renewDate} onChange={(event) => setRenewDate(event.target.value)} required />
            </label>
            <label className="renew-seat-option">
              <input type="checkbox" checked={chooseRenewSeat} onChange={(event) => setChooseRenewSeat(event.target.checked)} />
              Choose a different seat (otherwise keep Hall {student.hall} · {student.seat})
            </label>
            {chooseRenewSeat && <button
              type="button"
              className="seat-picker"
              onClick={() => onChooseSeat(renewHall, (s) => {
                setRenewHall(s.hall);
                setRenewSeat(s.number);
                setRenewAmount(String(s.hall === "A" ? settings.fees.A : settings.fees.B));
              })}
            >
              Renew in Hall {renewHall} · {renewSeat}
              <Search size={16} />
            </button>}
            <label className="field">
              Receipt note <span className="muted">(optional)</span>
              <textarea rows="3" maxLength={300} value={renewNote} onChange={(event) => setRenewNote(event.target.value)} placeholder="Add a note to print on the receipt" />
            </label>
            <PaymentFields
              method={method}
              setMethod={setMethod}
              transactionId={transactionId}
              setTransactionId={setTransactionId}
            />
            <button className="submit-button" onClick={renew}>
              Renew for one month
            </button>
          </div>
        )}
        {mode === "change" && (
          <div className="module-card module-form">
            <p>
              Current seat: Hall {student.hall} · {student.seat}
            </p>
            <button
              className="seat-picker"
              onClick={() =>
                onChooseSeat(student.hall, async (s) => {
                  try {
                    await api.post(`/students/${studentKey}/seat`, {
                      hall: s.hall,
                      seat: s.number,
                    });
                    onRefresh();
                    onClose();
                  } catch (e) {
                    const msg =
                      e.response?.data?.error || "Seat change failed.";
                    setError(msg);
                    onNotify?.(msg, "error");
                  }
                })
              }
            >
              Choose a vacant seat <Search size={17} />
            </button>
          </div>
        )}
        {mode === "leave" && (
          <div className="module-card module-form">
            <label className="field">
              Pending membership fee
              <input
                type="number"
                min="0"
                value={pendingFee}
                onChange={(e) => setPendingFee(e.target.value)}
              />
            </label>
            <label className="field">
              Damage deduction
              <input
                type="number"
                min="0"
                value={damage}
                onChange={(e) => setDamage(e.target.value)}
              />
            </label>
            <label className="field">
              Deduction reason
              <textarea
                rows="2"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Required when deducting damage charges"
              />
            </label>
            <p>
              Available deposit {money(student.depositBalance)} · Estimated
              refund{" "}
              {money(
                Math.max(
                  0,
                  Number(student.depositBalance) -
                    Number(pendingFee) -
                    Number(damage),
                ),
              )}
            </p>
            <PaymentFields
              method={method}
              setMethod={setMethod}
              transactionId={transactionId}
              setTransactionId={setTransactionId}
            />
            <button className="submit-button" onClick={leave}>
              Confirm leaving and refund
            </button>
          </div>
        )}
        <Message error={error} />
      </section>
      <ConfirmModal
        open={!!cancelMembershipId}
        title="Cancel membership"
        message="Cancel this membership and release the student seat? Process a separate deposit refund through Student leaving."
        confirmText="Cancel membership"
        danger
        busy={cancelBusy}
        onCancel={() => setCancelMembershipId(null)}
        onConfirm={confirmCancelMembership}
      />
      <ConfirmModal
        open={confirmDelete}
        title="Delete student"
        message={`Permanently delete ${student.name} (${student.id}), release their seat, and remove their payment and membership records?`}
        confirmText="Delete student"
        danger
        busy={deleteBusy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={confirmDeleteStudent}
      />
    </div>
  );
}
function PaymentFields({ method, setMethod, transactionId, setTransactionId }) {
  return (
    <>
      <label className="field">
        Refund/payment method
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          <option>Cash</option>
          <option>UPI</option>
        </select>
      </label>
      {method === "UPI" && (
        <label className="field">
          UPI transaction ID
          <input
            required
            value={transactionId}
            onChange={(e) => setTransactionId(e.target.value)}
          />
        </label>
      )}
    </>
  );
}
