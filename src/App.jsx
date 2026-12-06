import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Armchair,
  Bell,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  FileText,
  Home,
  Loader2,
  Mail,
  Menu,
  Plus,
  Search,
  Send,
  Settings,
  Users,
  Wallet,
  X,
} from "lucide-react";
import axios from "axios";
import {
  ActivityModule,
  AdminModule,
  EnquiriesModule,
  PaymentDashboardModule,
  ReportsModule,
  ReservationsModule,
  StudentActionSheet,
  key as makeKey,
} from "./Modules.jsx";
import { ConfirmModal } from "./Modal.jsx";

const isLocalHost =
  typeof window !== "undefined" &&
  /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
    window.location.hostname,
  );
const defaultApiBase =
  typeof window !== "undefined" && !isLocalHost
    ? "https://lab-mngt.onrender.com/api"
    : "/api";
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || defaultApiBase,
});
let pendingBlockingRequests = 0;
function reportRequestLoader(config, completed = false) {
  const url = String(config?.url || "");
  if (completed) {
    if (!config?._hasRequestLoader) return;
    pendingBlockingRequests = Math.max(0, pendingBlockingRequests - 1);
    config._hasRequestLoader = false;
    window.dispatchEvent(new CustomEvent("app:request-loader", {
      detail: { count: pendingBlockingRequests, message: pendingBlockingRequests ? "Working…" : "" },
    }));
    return;
  }
  const method = String(config?.method || "get").toLowerCase();
  const shouldBlock = !["get", "head", "options"].includes(method) ||
    /\/bootstrap(?:\?|$)|\/reports\/|\/admin\/export/.test(url);
  if (!shouldBlock) return;
  config._hasRequestLoader = true;
  pendingBlockingRequests += 1;
  const message = /\/renew(?:\?|$)/.test(url) ? "Recording renewal and preparing receipt…" :
    /\/receipt(?:\?|$)/.test(url) ? "Preparing payment receipt…" :
    /\/bootstrap(?:\?|$)/.test(url) ? "Loading student and seat records…" :
    /\/reports\/|\/admin\/export/.test(url) ? "Preparing report…" : "Saving your changes…";
  window.dispatchEvent(new CustomEvent("app:request-loader", {
    detail: { count: pendingBlockingRequests, message },
  }));
}
api.interceptors.request.use((config) => {
  reportRequestLoader(config);
  return config;
});
api.interceptors.response.use(
  (response) => {
    reportRequestLoader(response.config, true);
    return response;
  },
  (error) => {
    reportRequestLoader(error.config, true);
    return Promise.reject(error);
  },
);
const seedSeats = [
  ...Array.from({ length: 103 }, (_, i) => ({
    number: `A${i + 1}`,
    hall: "A",
    status: "vacant",
  })),
  ...Array.from({ length: 88 }, (_, i) => ({
    number: `B${i + 1}`,
    hall: "B",
    status: "vacant",
  })),
];
const seed = {
  seats: seedSeats,
  students: [],
  payments: [],
  operationalCollections: 0,
  settings: {
    fees: { A: 0, B: 0 },
    deposit: 0,
    libraryName: "Drona Abhyasika Shakha 2",
  },
};
const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const today = () => new Date().toISOString().slice(0, 10);
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export default function App() {
  const [data, setData] = useState(seed),
    [page, setPage] = useState("Home"),
    [showAdmission, setShowAdmission] = useState(false),
    [showSeatMap, setShowSeatMap] = useState(false),
    [notice, setNotice] = useState(null),
    [requestLoader, setRequestLoader] = useState(null),
    [confirmBackup, setConfirmBackup] = useState(false),
    [backupBusy, setBackupBusy] = useState(false),
    [isAdmin, setIsAdmin] = useState(false),
    [query, setQuery] = useState(""),
    [session, setSession] = useState(() => {
      try {
        return JSON.parse(
          sessionStorage.getItem("studyspace-session") || "null",
        );
      } catch {
        return null;
      }
    }),
    [loginBusy, setLoginBusy] = useState(false),
    [serverState, setServerState] = useState("waking"),
    [receipt, setReceipt] = useState(null),
    [driveStatus, setDriveStatus] = useState(null),
    [driveFiles, setDriveFiles] = useState([]),
    [recordsReady, setRecordsReady] = useState(false),
    [conversion, setConversion] = useState(null),
    [seatTask, setSeatTask] = useState(null),
    [selectedStudent, setSelectedStudent] = useState(null);
  function notify(text, type = "success") {
    setNotice(text ? { text, type } : null);
  }
  useEffect(() => {
    const updateLoader = (event) => {
      setRequestLoader(event.detail.count > 0 ? event.detail : null);
    };
    window.addEventListener("app:request-loader", updateLoader);
    return () => window.removeEventListener("app:request-loader", updateLoader);
  }, []);
  useEffect(() => {
    let active = true;
    const wakeup = () =>
      api
        .get("/wakeup", { timeout: 65000 })
        .then(() => {
          if (active) setServerState("ready");
        })
        .catch(() => {
          if (active) setServerState("offline");
        });
    wakeup();
    const timer = setInterval(wakeup, 10 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function refreshRecords() {
    const { data: r } = await api.get("/bootstrap");
    setData((d) => ({
      ...d,
      seats: r.seats.map((s) => ({
        number: s.number,
        hall: s.hall,
        status: s.status,
        studentId: s.student?.studentId,
        studentName: s.student?.name,
      })),
      students: r.students.map((s) => ({
        id: s.studentId,
        mongoId: s._id,
        name: s.name,
        mobile: s.mobile,
        email: s.email,
        hall: s.hall,
        seat: s.seat,
        status: s.status,
        membershipEnd: s.membershipEnd,
        depositBalance: s.depositBalance,
      })),
      operationalCollections:
        r.operationalCollections ?? d.operationalCollections,
      settings: {
        fees: { A: r.settings.hallAFee, B: r.settings.hallBFee },
        deposit: r.settings.securityDeposit,
        libraryName: r.settings.libraryName,
      },
    }));
    if (r.drive !== undefined) setDriveStatus(r.drive);
    setRecordsReady(true);
  }
  useEffect(() => {
    if (session) {
      sessionStorage.setItem("studyspace-session", JSON.stringify(session));
      api.defaults.headers.common.Authorization = `Bearer ${session.token}`;
      if (!session.user?.username) {
        api.get("/auth/me").then(({ data: user }) => {
          setSession((current) => current?.token === session.token
            ? { ...current, user }
            : current);
        }).catch(() => {});
      }
      setRecordsReady(false);
      setData(seed);
      refreshRecords().catch((e) => {
        setSession(null);
        sessionStorage.removeItem("studyspace-session");
        notify(
          e.response?.data?.error || "Could not load library records.",
          "error",
        );
      });
    } else {
      setRecordsReady(false);
      sessionStorage.removeItem("studyspace-session");
      delete api.defaults.headers.common.Authorization;
    }
  }, [session]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(null), 4000);
      return () => clearTimeout(t);
    }
  }, [notice]);
  useEffect(() => {
    setIsAdmin(session?.user?.role === "admin");
    if (session?.user?.role !== "admin") setDriveStatus(null);
  }, [session]);
  useEffect(() => {
    if (page === "Drive files" && session?.user?.role === "admin")
      api
        .get("/admin/drive/files")
        .then((r) => setDriveFiles(r.data))
        .catch((e) =>
          notify(
            e.response?.data?.error || "Could not load stored files.",
            "error",
          ),
        );
  }, [page, session]);
  const occupied = data.seats.filter((s) => s.status === "occupied").length,
    reserved = data.seats.filter((s) => s.status === "reserved").length,
    vacant = data.seats.length - occupied - reserved;
  const students = data.students.filter((s) => s.status === "active");
  const filteredStudents = useMemo(
    () => {
      const needle = query.toLowerCase().replace(/[\s-]/g, "");
      return data.students.filter((s) =>
        `${s.name} ${s.mobile} ${s.id} ${s.hall} ${s.seat} ${s.hall}${s.seat}`
          .toLowerCase()
          .replace(/[\s-]/g, "")
          .includes(needle),
      );
    },
    [data.students, query],
  );
  async function openReceipt(payment) {
    try {
      notify("Preparing receipt…");
      setReceipt(await fetchReceipt(payment));
      notify("Receipt ready to share.");
    } catch (e) {
      notify(e.response?.data?.error || "Could not generate receipt.", "error");
    }
  }
  async function connectDrive() {
    try {
      const { data: r } = await api.get("/admin/drive/connect-url");
      window.location.assign(r.url);
    } catch (e) {
      notify(
        e.response?.data?.error || "Could not start Google Drive connection.",
        "error",
      );
    }
  }
  async function openDriveFile(file, download = false) {
    try {
      const r = await api.get(
        `/admin/drive/files/${file._id}${download ? "?download=1" : ""}`,
        { responseType: "blob" },
      );
      const url = URL.createObjectURL(r.data);
      if (download) {
        const a = document.createElement("a");
        a.href = url;
        a.download = file.fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      } else window.open(url, "_blank", "noopener");
    } catch (e) {
      notify(
        e.response?.data?.error || "Could not open the stored file.",
        "error",
      );
    }
  }
  async function saveAdmission(form) {
    const config =
      conversion?.kind === "enquiry"
        ? { url: `/enquiries/${conversion.item._id}/convert`, body: form }
        : conversion?.kind === "reservation"
          ? { url: `/reservations/${conversion.item._id}/convert`, body: form }
          : { url: "/admissions", body: form };
    try {
      const { data: result } = await api.post(config.url, config.body, {
        headers: { "Idempotency-Key": form.idempotencyKey || makeKey() },
      });
      setShowAdmission(false);
      setConversion(null);
      if (result.emailStatus === "sent")
        notify(
          `Admission complete · ${result.student.studentId} · Receipt emailed`,
        );
      else if (result.emailStatus === "failed")
        notify(
          `Admission complete · ${result.student.studentId} (receipt email failed)`,
          "error",
        );
      else notify(`Admission complete · ${result.student.studentId}`);
      setPage("Students");
      await refreshRecords();
      return result;
    } catch (e) {
      notify(
        e.response?.data?.error || "Could not save admission. Please retry.",
        "error",
      );
      throw e;
    }
  }
  if (!session?.token)
    return (
      <LoginScreen
        busy={loginBusy}
        serverState={serverState}
        notice={notice?.text || ""}
        onLogin={async (username, password) => {
          setLoginBusy(true);
          try {
            const { data: r } = await api.post("/auth/login", {
              username: username.trim(),
              password,
            });
            api.defaults.headers.common.Authorization = `Bearer ${r.token}`;
            setSession(r);
            setIsAdmin(r.user.role === "admin");
          } catch (e) {
            throw new Error(
              e.response?.data?.error ||
                e.response?.data?.message ||
                "Could not reach the library API.",
            );
          } finally {
            setLoginBusy(false);
          }
        }}
      />
    );
  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            setPage("Home");
          }}
        >
          <span className="brand-icon brand-logo">
            <img src="/logo.png" alt="SarvonTech" />
          </span>
          <span>
            Drona Abhyasika 2<span className="brand-sub">LIBRARY PORTAL</span>
          </span>
        </a>
        <button className="icon-button notification" aria-label="Notifications">
          <Bell size={19} />
          <i />
        </button>
      </header>
      <main className="main-content">
        {page === "Home" && (
          <>
            <div className="welcome">
              <div>
                <p className="eyebrow">
                  {new Date().toLocaleDateString("en-IN", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                  })}
                </p>
                <h1>
                  {greeting()}, {session.user?.name?.split(" ")[0] || "there"}
                </h1>
                <p className="muted">
                  Here’s what’s happening at your library.
                </p>
              </div>
              <div className="avatar-group">
              <span className="avatar" aria-label={session.user?.name}>
                {getInitials(session.user?.name)}
              </span>
              <span className="avatar-role" aria-label={session.user?.role}>
                {session.user?.role === "admin" ? "Admin" : "Coordinator"}
              </span>
              </div>
            </div>
            <div className="quick-actions">
              <button
                className="primary-action"
                disabled={!recordsReady}
                onClick={() => setShowAdmission(true)}
              >
                <span>
                  <Plus size={22} />
                </span>
                <b>{recordsReady ? "New admission" : "Loading…"}</b>
                <small>Register a student</small>
              </button>
              <button
                className="secondary-action"
                disabled={!recordsReady}
                onClick={() => setShowSeatMap(true)}
              >
                <span>
                  <Armchair size={22} />
                </span>
                <b>Find a seat</b>
                <small>{vacant} seats available</small>
              </button>
            </div>
            <div className="dashboard-shortcuts">
              <button onClick={() => setPage("Enquiries")}>
                <i className="sc-icon blue">
                  <Users size={15} />
                </i>
                New enquiry
              </button>
              <button onClick={() => setPage("Students")}>
                <i className="sc-icon peach">
                  <Clock3 size={15} />
                </i>
                Renew membership
              </button>
              <button onClick={() => setPage("Students")}>
                <i className="sc-icon green-bg">
                  <ArrowLeftRight size={15} />
                </i>
                Seat change
              </button>
              <button onClick={() => setPage("Students")}>
                <i className="sc-icon green-bg">
                  <Wallet size={15} />
                </i>
                Record payment
              </button>
              <button onClick={() => setPage("Students")}>
                <i className="sc-icon blue">
                  <Search size={15} />
                </i>
                Student search
              </button>
              <button onClick={() => setShowSeatMap(true)}>
                <i className="sc-icon peach">
                  <Armchair size={15} />
                </i>
                Vacant seats
              </button>
            </div>
            <section className="section">
              <div className="section-heading">
                <div>
                  <h2>Seat overview</h2>
                  <p>Live availability across both halls</p>
                </div>
                <button
                  className="text-button"
                  onClick={() => setShowSeatMap(true)}
                >
                  View all <ArrowUpRight size={16} />
                </button>
              </div>
              <div className="overview-card">
                <div className="seat-summary">
                  <div>
                    <span className="legend-dot green" />
                    <b>{vacant}</b>
                    <small>Vacant</small>
                  </div>
                  <div>
                    <span className="legend-dot yellow" />
                    <b>{reserved}</b>
                    <small>Reserved</small>
                  </div>
                  <div>
                    <span className="legend-dot red" />
                    <b>{occupied}</b>
                    <small>Occupied</small>
                  </div>
                </div>
                <div className="hall-bars">
                  {["A", "B"].map((h) => {
                    const all = data.seats.filter((s) => s.hall === h),
                      used = all.filter((s) => s.status !== "vacant").length;
                    return (
                      <div className="hall-row" key={h}>
                        <span>Hall {h}</span>
                        <div className="progress">
                          <i
                            style={{ width: `${(used / all.length) * 100}%` }}
                          />
                        </div>
                        <b>
                          {used}/{all.length}
                        </b>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
            <section className="section operational">
              <div className="section-heading">
                <div>
                  <h2>Today at a glance</h2>
                  <p>Your essential operations</p>
                </div>
                <span className="live-label">
                  <i /> LIVE
                </span>
              </div>
              <div className="stats-grid">
                <div className="stat-card">
                  <span className="stat-icon blue">
                    <Users size={18} />
                  </span>
                  <b>{students.length}</b>
                  <small>Active students</small>
                </div>
                <div className="stat-card">
                  <span className="stat-icon peach">
                    <Clock3 size={18} />
                  </span>
                  <b>
                    {
                      data.students.filter(
                        (s) =>
                          s.membershipEnd &&
                          s.membershipEnd <=
                            new Date(Date.now() + 7 * 864e5)
                              .toISOString()
                              .slice(0, 10),
                      ).length
                    }
                  </b>
                  <small>Expiring soon</small>
                </div>
                {isAdmin && (
                  <div className="stat-card">
                    <span className="stat-icon green-bg">
                      <Wallet size={18} />
                    </span>
                    <b>{money(data.operationalCollections)}</b>
                    <small>Operational collections</small>
                  </div>
                )}
              </div>
            </section>
            <section className="section activity-section">
              <div className="section-heading">
                <div>
                  <h2>Recent admissions</h2>
                  <p>Latest students in the library</p>
                </div>
                <button
                  className="text-button"
                  onClick={() => setPage("Students")}
                >
                  See all <ArrowUpRight size={16} />
                </button>
              </div>
              {students.length ? (
                students
                  .slice(0, 4)
                  .map((s) => (
                    <StudentRow
                      key={s.id}
                      student={s}
                      onClick={() => setSelectedStudent(s)}
                    />
                  ))
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Users size={21} />
                  </div>
                  <b>It's quiet in here</b>
                  <p>New admissions will show up here.</p>
                  <button onClick={() => setShowAdmission(true)}>
                    Register a student <ArrowUpRight size={15} />
                  </button>
                </div>
              )}
            </section>
          </>
        )}
        {page === "Students" && (
          <>
            <div className="page-title">
              <p className="eyebrow">LIBRARY RECORDS</p>
              <h1>Students</h1>
              <p className="muted">
                {data.students.length} registered students
              </p>
            </div>
            <label className="searchbox">
              <Search size={19} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, mobile, ID or seat no."
              />
              <span>⌕</span>
            </label>
            {filteredStudents.length ? (
              filteredStudents.map((s) => (
                <StudentRow
                  key={s.id}
                  student={s}
                  onClick={() => setSelectedStudent(s)}
                />
              ))
            ) : (
              <div className="empty-state">
                <div className="empty-icon">
                  <Search size={21} />
                </div>
                <b>No students found</b>
                <p>Try another name or mobile number.</p>
              </div>
            )}
          </>
        )}
        {page === "Payments" && (
          <PaymentDashboardModule api={api} onReceipt={openReceipt} />
        )}
        {page === "Enquiries" && (
          <EnquiriesModule
            api={api}
            onNotify={notify}
            onConvert={(enquiry) => {
              setConversion({ kind: "enquiry", item: enquiry });
              setShowAdmission(true);
            }}
          />
        )}
        {page === "Reservations" && (
          <ReservationsModule
            api={api}
            onNotify={notify}
            onChooseSeat={(hall, onSelect) => {
              setSeatTask({ hall, onSelect });
              setShowSeatMap(true);
            }}
            onConvert={(reservation) => {
              setConversion({ kind: "reservation", item: reservation });
              setShowAdmission(true);
            }}
          />
        )}
        {page === "Admin" && session.user?.role === "admin" && (
          <AdminModule
            api={api}
            onNotify={notify}
            isMaster={session.user?.isMaster}
          />
        )}
        {page === "Reports" && session.user?.role === "admin" && (
          <ReportsModule api={api} />
        )}
        {page === "Activity" && <ActivityModule api={api} isMaster={session.user?.isMaster} onNotify={notify} />}
        {page === "Drive files" && (
          <>
            <div className="page-title">
              <p className="eyebrow">PRIVATE CLOUD STORAGE</p>
              <h1>Drive files</h1>
              <p className="muted">
                Files saved to the linked library Drive account.
              </p>
            </div>
            {driveFiles.length ? (
              driveFiles.map((f) => (
                <div className="student-row" key={f._id}>
                  <div className="student-avatar">
                    <FileText size={17} />
                  </div>
                  <div className="student-info">
                    <b>{f.fileName}</b>
                    <small>
                      {f.category.replaceAll("_", " ")} ·{" "}
                      {f.uploadedAt
                        ? new Date(f.uploadedAt).toLocaleDateString("en-IN")
                        : f.status}
                    </small>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => openDriveFile(f)}
                    aria-label="Preview file"
                  >
                    <FileText size={17} />
                  </button>
                  <button
                    className="text-button"
                    onClick={() => openDriveFile(f, true)}
                    aria-label="Download file"
                  >
                    <ArrowDownLeft size={17} />
                  </button>
                </div>
              ))
            ) : (
              <div className="empty-state">
                <div className="empty-icon">
                  <FileText size={21} />
                </div>
                <b>No stored files yet</b>
                <p>Generated receipts and exports will appear here.</p>
              </div>
            )}
          </>
        )}
        {page === "More" && (
          <>
            <div className="page-title">
              <p className="eyebrow">YOUR WORKSPACE</p>
              <h1>More</h1>
              <p className="muted">
                Signed in as {session.user?.name} · {session.user?.role}
              </p>
            </div>
            <div className="menu-list">
              <button onClick={() => setShowSeatMap(true)}>
                <Armchair />
                Seat map<span>{vacant} vacant</span>
              </button>
              <button onClick={() => setPage("Payments")}>
                <Wallet />
                Payment history
                <ArrowUpRight />
              </button>
              <button onClick={() => setPage("Enquiries")}>
                <Users />
                Enquiries
                <ArrowUpRight />
              </button>
              <button onClick={() => setPage("Reservations")}>
                <Armchair />
                Seat reservations
                <ArrowUpRight />
              </button>
              <button onClick={() => setPage("Activity")}>
                <Activity />
                My activity
                <ArrowUpRight />
              </button>
              {session.user?.role === "admin" && (
                <>
                  <button onClick={() => setPage("Admin")}>
                    <Settings />
                    Settings & coordinators
                    <ArrowUpRight />
                  </button>
                  <button onClick={() => setPage("Reports")}>
                    <Wallet />
                    Financial reports
                    <ArrowUpRight />
                  </button>
                  <button onClick={() => setPage("Drive files")}>
                    <FileText />
                    Drive files
                    <ArrowUpRight />
                  </button>
                  <button onClick={connectDrive}>
                    <Settings />
                    Google Drive
                    <span>
                      {driveStatus?.connected
                        ? driveStatus.email
                        : "Connect account"}
                    </span>
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await api.post("/admin/drive/monthly-report", {
                          month: new Date().toISOString().slice(0, 7),
                        });
                        notify("Monthly report saved to Drive.");
                      } catch (e) {
                        notify(
                          e.response?.data?.error || "Report export failed.",
                          "error",
                        );
                      }
                    }}
                  >
                    <FileText />
                    Save monthly report
                    <ArrowUpRight />
                  </button>
                  <button onClick={() => setConfirmBackup(true)}>
                    <Activity />
                    Back up database
                    <ArrowUpRight />
                  </button>
                  {isAdmin && (
                    <button onClick={() => setIsAdmin(false)}>
                      <Wallet />
                      Hide collections
                    </button>
                  )}
                </>
              )}
              <button
                onClick={() => {
                  setSession(null);
                  setPage("Home");
                }}
              >
                <X />
                Sign out
                <ArrowUpRight />
              </button>
            </div>
          </>
        )}
        <p className="credit-line">
          Powered by{" "}
          <a
            href="https://sarvontech.in"
            target="_blank"
            rel="noopener noreferrer"
          >
            sarvontech.in
          </a>
        </p>
      </main>
      <nav className="bottom-nav" aria-label="Main navigation">
        {[
          [Home, "Home"],
          [Users, "Students"],
          [Wallet, "Payments"],
          [Menu, "More"],
        ].map(([Icon, name]) => (
          <button
            key={name}
            className={page === name ? "active" : ""}
            onClick={() => setPage(name)}
          >
            <Icon size={20} strokeWidth={page === name ? 2.3 : 1.8} />
            <span>{name}</span>
          </button>
        ))}
      </nav>
      {showAdmission && (
        <AdmissionSheet
          data={data}
          role={session.user?.role}
          initial={
            conversion
              ? {
                  ...conversion.item,
                  seat:
                    conversion.kind === "reservation"
                      ? conversion.item.seat
                      : "",
                }
              : undefined
          }
          reservedMode={conversion?.kind === "reservation"}
          onClose={() => {
            setShowAdmission(false);
            setConversion(null);
          }}
          onSave={saveAdmission}
        />
      )}
      {showSeatMap && (
        <SeatSheet
          data={data}
          initialHall={seatTask?.hall}
          onChoose={seatTask?.onSelect}
          onClose={() => {
            setShowSeatMap(false);
            setSeatTask(null);
          }}
        />
      )}
      {selectedStudent && (
        <StudentActionSheet
          api={api}
          role={session.user?.role}
          student={selectedStudent}
          settings={data.settings}
          onNotify={notify}
          onReceipt={openReceipt}
          onClose={() => setSelectedStudent(null)}
          onRefresh={async () => {
            await refreshRecords();
            notify("Student record updated.");
          }}
          onChooseSeat={(hall, onSelect) => {
            setSeatTask({ hall, onSelect });
            setShowSeatMap(true);
          }}
        />
      )}
      {receipt && (
        <ReceiptSheet
          receipt={receipt}
          onClose={() => setReceipt(null)}
          onShare={() => sharePdf(receipt, notify)}
          onEmail={() => emailReceipt(receipt, notify)}
        />
      )}
      {requestLoader && <div className="request-loader-backdrop" role="status" aria-live="polite" aria-busy="true">
        <div className="request-loader-card">
          <span className="request-loader-icon"><Loader2 size={30} className="request-loader-spinner" /></span>
          <b>{requestLoader.message}</b>
          <span className="request-loader-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="request-loader-track" aria-hidden="true"><i /></span>
          <small>Please wait a moment. Avoid repeating the action.</small>
        </div>
      </div>}
      <ConfirmModal
        open={confirmBackup}
        title="Back up database"
        message="Create a compressed backup of library records and save it to Google Drive?"
        confirmText="Create backup"
        busy={backupBusy}
        onCancel={() => setConfirmBackup(false)}
        onConfirm={async () => {
          setBackupBusy(true);
          try {
            await api.post("/admin/drive/database-backup");
            setConfirmBackup(false);
            notify("Database backup saved to Drive.");
          } catch (e) {
            notify(e.response?.data?.error || "Backup export failed.", "error");
          } finally {
            setBackupBusy(false);
          }
        }}
      />
      {notice && (
        <div
          className={`toast ${notice.type === "error" ? "error" : ""}`}
          role="status"
        >
          {notice.type === "error" ? (
            <AlertCircle size={18} />
          ) : (
            <Check size={18} />
          )}
          {notice.text}
        </div>
      )}
    </div>
  );
}

function getInitials(name = "") {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function StudentRow({ student: s, onClick }) {
  return (
    <button
      type="button"
      className="student-row student-row-button"
      onClick={onClick}
    >
      <div className="student-avatar">
        {s.name
          .split(/\s+/)
          .map((x) => x[0])
          .slice(0, 2)
          .join("")
          .toUpperCase()}
      </div>
      <div className="student-info">
        <b>{s.name}</b>
        <small>
          {s.id} · Hall {s.hall} · Seat {s.seat}
        </small>
      </div>
      <span className="status-pill">
        {s.status === "active" ? "Active" : "Left"}
      </span>
    </button>
  );
}
function PaymentRow({ payment: p, onReceipt }) {
  return (
    <div className="payment-entry">
      <div className="payment-row">
        <div className="payment-icon">
          <ArrowDownLeft size={18} />
        </div>
        <div className="student-info">
          <b>{p.name}</b>
          <small>
            {p.type} · {p.method} ·{" "}
            {new Date(p.date).toLocaleDateString("en-IN")}
          </small>
        </div>
        <strong>{money(p.amount)}</strong>
      </div>
      <button className="receipt-action" onClick={onReceipt}>
        <FileText size={16} /> Receipt · {p.receipt || "Preview & share"}
      </button>
    </div>
  );
}

function LoginScreen({ busy, serverState, notice, onLogin }) {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState("");
  const serverHint =
    serverState === "waking"
      ? "Waking up server…"
      : serverState === "ready"
        ? "Server ready"
        : "Server unreachable — login may retry connection";
  async function submit(e) {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      return;
    }
    try {
      setError("");
      await onLogin(username.trim(), password);
    } catch (err) {
      setError(
        err.message || "Sign in failed. Check your details and try again.",
      );
    }
  }
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="brand-icon brand-logo login-mark">
          <img src="/logo.png" alt="SarvonTech" />
        </div>
        <p className="eyebrow">STUDY LIBRARY PORTAL</p>
        <h1>Welcome back</h1>
        <p className="muted">
          Sign in with your coordinator account. · {serverHint}
        </p>
        <form onSubmit={submit}>
          <label className="field">
            Username
            <input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Your username"
            />
          </label>
          <label className="field">
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
            />
          </label>
          {(error || notice) && <p className="form-error">{error || notice}</p>}
          <button className="submit-button" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="credit-line">
          Powered by{" "}
          <a
            href="https://sarvontech.in"
            target="_blank"
            rel="noopener noreferrer"
          >
            sarvontech.in
          </a>
        </p>
      </div>
    </div>
  );
}

async function fetchReceipt(payment) {
  const response = await api.post(`/payments/${payment.id}/receipt`, null, {
    responseType: "blob",
  });
  const url = URL.createObjectURL(response.data);
  return { url, name: `${payment.receipt || "receipt"}.pdf`, payment };
}
function ReceiptSheet({ receipt, onClose, onShare, onEmail }) {
  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <section className="sheet receipt-sheet">
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div>
            <p className="eyebrow">PAYMENT RECEIPT</p>
            <h2>{receipt.payment.receipt || "Receipt preview"}</h2>
            <p className="muted">
              {receipt.payment.name} · {money(receipt.payment.amount)}
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <iframe
          className="receipt-preview"
          src={receipt.url}
          title="Receipt PDF preview"
        />
        <div className="receipt-buttons">
          <button onClick={onShare}>
            <Send size={18} /> WhatsApp / Share PDF
          </button>
          <button onClick={onEmail}>
            <Mail size={18} /> Email receipt
          </button>
          <a href={receipt.url} download={receipt.name}>
            <FileText size={18} /> Download PDF
          </a>
        </div>
        <p className="muted receipt-status">
          Sharing opens your Android share sheet when PDF sharing is supported.
        </p>
      </section>
    </div>
  );
}
async function sharePdf(receipt, notify) {
  try {
    const response = await fetch(receipt.url),
      blob = await response.blob(),
      file = new File([blob], receipt.name, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: "Library payment receipt",
      });
      notify("Receipt shared.");
    } else {
      const a = document.createElement("a");
      a.href = receipt.url;
      a.download = receipt.name;
      a.click();
      notify("PDF downloaded. Attach it in WhatsApp to share.");
    }
  } catch (e) {
    if (e.name !== "AbortError")
      notify("Could not share the PDF. Use Download PDF instead.", "error");
  }
}
async function emailReceipt(receipt, notify) {
  try {
    await api.post(`/payments/${receipt.payment.id}/email`);
    notify("Receipt email sent.");
  } catch (e) {
    notify(e.response?.data?.error || "Email could not be sent.", "error");
  }
}

function AdmissionSheet({
  data,
  role,
  initial,
  reservedMode,
  onClose,
  onSave,
}) {
  const [form, setForm] = useState(() => ({
      name: initial?.name || "",
      mobile: initial?.mobile || "",
      email: initial?.email || "",
      hall: initial?.hall || "A",
      seat: initial?.seat || "",
      monthlyFee: data.settings.fees[initial?.hall || "A"] ?? 0,
      deposit: data.settings.deposit ?? 0,
      advance: "",
      method: "Cash",
      upiId: "",
      note: initial?.notes || initial?.note || "",
      idempotencyKey: makeKey(),
    })),
    [searchSeat, setSearchSeat] = useState(""),
    [showSeats, setShowSeats] = useState(false),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [confirming, setConfirming] = useState(false);
  const free = data.seats.filter(
    (s) =>
      s.hall === form.hall &&
      s.status === "vacant" &&
      s.number.toLowerCase().includes(searchSeat.toLowerCase()),
  );
  function field(k, v) {
    setForm((f) => ({
      ...f,
      [k]: v,
      ...(k === "hall"
        ? { seat: "", monthlyFee: data.settings.fees[v] ?? f.monthlyFee }
        : {}),
    }));
    setError("");
  }
  function submit(e) {
    e.preventDefault();
    if (!form.name.trim()) {
      setError("Enter the student’s full name.");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(form.mobile)) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    if (!form.seat) {
      setError("Choose an available seat.");
      return;
    }
    if (
      form.monthlyFee === "" ||
      Number(form.monthlyFee) < 0 ||
      form.deposit === "" ||
      Number(form.deposit) < 0
    ) {
      setError("Enter valid monthly fee and security deposit amounts.");
      return;
    }
    if (form.method === "UPI" && !form.upiId.trim()) {
      setError("Enter the UPI transaction ID.");
      return;
    }
    setError("");
    setConfirming(true);
  }
  async function confirmSave() {
    setSaving(true);
    try {
      await onSave({
        ...form,
        name: form.name.trim(),
        note: form.note.trim(),
        monthlyFee: Number(form.monthlyFee || 0),
        deposit: Number(form.deposit || 0),
        advance: Number(form.advance || 0),
      });
    } catch (e) {
      setConfirming(false);
      setSaving(false);
      setError(
        e.response?.data?.error ||
          e.message ||
          "Could not save admission. Please retry.",
      );
    }
  }
  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <section className="sheet admission-sheet">
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div>
            <p className="eyebrow">NEW STUDENT</p>
            <h2>Quick admission</h2>
            <p className="muted">A few details and you’re done.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <form onSubmit={submit} className="admission-form">
          <div className="form-section-label">
            <span>1</span>Student details
          </div>
          <label className="field">
            Full name
            <input
              autoFocus
              value={form.name}
              onChange={(e) => field("name", e.target.value)}
              placeholder="e.g. Aarya Sharma"
              autoComplete="name"
            />
          </label>
          <label className="field">
            Mobile number
            <div className="phone-input">
              <span>+91</span>
              <input
                type="tel"
                inputMode="numeric"
                maxLength="10"
                value={form.mobile}
                onChange={(e) =>
                  field(
                    "mobile",
                    e.target.value.replace(/\D/g, "").slice(0, 10),
                  )
                }
                placeholder="10-digit number"
                autoComplete="tel-national"
              />
            </div>
          </label>
          <label className="field">
            Email <em>Optional</em>
            <input
              type="email"
              value={form.email}
              onChange={(e) => field("email", e.target.value)}
              placeholder="name@example.com"
              autoComplete="email"
            />
          </label>
          <div className="form-section-label">
            <span>2</span>Hall & seat
          </div>
          {reservedMode ? (
            <div className="seat-picker has-seat">
              <span className="seat-mini">
                <Armchair size={18} />
              </span>
              <span>
                <b>{form.seat}</b>
                <small>Reserved seat</small>
              </span>
            </div>
          ) : (
            <>
              <div className="hall-switch">
                {["A", "B"].map((h) => (
                  <button
                    type="button"
                    className={form.hall === h ? "selected" : ""}
                    onClick={() => field("hall", h)}
                    key={h}
                  >
                    Hall {h}
                    <small>
                      {
                        data.seats.filter(
                          (s) => s.hall === h && s.status === "vacant",
                        ).length
                      }{" "}
                      vacant
                    </small>
                  </button>
                ))}
              </div>
              <button
                className={`seat-picker ${form.seat ? "has-seat" : ""}`}
                type="button"
                onClick={() => setShowSeats((s) => !s)}
              >
                <span className="seat-mini">
                  <Armchair size={18} />
                </span>
                <span>
                  <b>{form.seat || "Choose a vacant seat"}</b>
                  <small>
                    {form.seat ? "Tap to change seat" : "Seat selection"}
                  </small>
                </span>
                <ChevronDown size={18} />
              </button>
              {showSeats && (
                <div className="seat-chooser">
                  <label className="seat-search">
                    <Search size={16} />
                    <input
                      value={searchSeat}
                      onChange={(e) => setSearchSeat(e.target.value)}
                      placeholder={`Search ${form.hall} seat number`}
                    />
                  </label>
                  <div className="seat-options">
                    {free.slice(0, 60).map((s) => (
                      <button
                        type="button"
                        key={s.number}
                        className={form.seat === s.number ? "chosen" : ""}
                        onClick={() => {
                          field("seat", s.number);
                          setShowSeats(false);
                        }}
                      >
                        {s.number}
                      </button>
                    ))}
                    {free.length > 60 && (
                      <small className="seat-hint">
                        Search to narrow {free.length - 60} more seats.
                      </small>
                    )}
                    {!free.length && (
                      <small className="seat-hint">
                        No vacant seats match.
                      </small>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
          <div className="form-section-label">
            <span>3</span>Payment
          </div>
          <div className="payment-fields">
            <label className="field">
              Monthly fee
              <input
                type="number"
                min="0"
                inputMode="decimal"
                value={form.monthlyFee}
                onChange={(e) => field("monthlyFee", e.target.value)}
              />
            </label>
            <label className="field">
              Security deposit
              <input
                type="number"
                min="0"
                inputMode="decimal"
                value={form.deposit}
                onChange={(e) => field("deposit", e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            Advance payment <em>Optional</em>
            <input
              type="number"
              min="0"
              inputMode="decimal"
              value={form.advance}
              onChange={(e) => field("advance", e.target.value)}
              placeholder="₹0"
            />
          </label>
          <div className="method-toggle">
            {["Cash", "UPI"].map((m) => (
              <button
                type="button"
                key={m}
                className={form.method === m ? "selected" : ""}
                onClick={() => field("method", m)}
              >
                {m}
              </button>
            ))}
          </div>
          {form.method === "UPI" && (
            <label className="field">
              UPI transaction ID
              <input
                value={form.upiId}
                onChange={(e) => field("upiId", e.target.value)}
                placeholder="Transaction reference"
              />
            </label>
          )}
          <label className="field">
            Note <em>Optional</em>
            <textarea
              rows="2"
              maxLength="500"
              value={form.note}
              onChange={(e) => field("note", e.target.value)}
              placeholder="e.g. Batch timing, concession, or remarks"
            />
          </label>
          <div className="total-line">
            <span>Total to collect</span>
            <b>
              {money(
                Number(form.monthlyFee || 0) +
                  Number(form.deposit || 0) +
                  Number(form.advance || 0),
              )}
            </b>
          </div>
          {error && <div className="form-error">{error}</div>}
          <button className="submit-button" type="submit" disabled={saving}>
            {saving ? (
              "Saving admission…"
            ) : (
              <>
                <Check size={19} /> Confirm admission
              </>
            )}
          </button>
          <p className="secure-note">
            <Check size={14} /> Membership active for one month after admission
          </p>
        </form>
      </section>
      <ConfirmModal
        open={confirming}
        title="Confirm admission"
        message={`Admit ${form.name.trim()} to seat ${form.seat} with total payment ${money(Number(form.monthlyFee || 0) + Number(form.deposit || 0) + Number(form.advance || 0))} (${form.method})?`}
        confirmText="Confirm admission"
        busy={saving}
        onCancel={() => setConfirming(false)}
        onConfirm={confirmSave}
      />
    </div>
  );
}

function SeatSheet({ data, initialHall, onChoose, onClose }) {
  const [hall, setHall] = useState(initialHall || "A"),
    [filter, setFilter] = useState("all"),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState(null);
  const seats = data.seats.filter(
    (s) =>
      s.hall === hall &&
      (filter === "all" || s.status === filter) &&
      s.number.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div
      className="sheet-backdrop seat-map-backdrop"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <section className="sheet seat-sheet">
        <div className="sheet-handle" />
        <div className="sheet-header">
          <div>
            <p className="eyebrow">SEAT MANAGEMENT</p>
            <h2>Find a seat</h2>
            <p className="muted">Tap a seat to see its status.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="hall-switch seat-halls">
          {["A", "B"].map((h) => (
            <button
              type="button"
              className={hall === h ? "selected" : ""}
              onClick={() => {
                setHall(h);
                setSelected(null);
              }}
              key={h}
            >
              Hall {h}
              <small>
                {
                  data.seats.filter(
                    (s) => s.hall === h && s.status === "vacant",
                  ).length
                }{" "}
                vacant
              </small>
            </button>
          ))}
        </div>
        <label className="seat-search full">
          <Search size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Find ${hall} seat…`}
          />
        </label>
        <div className="filter-chips">
          {[
            ["all", "All"],
            ["vacant", "Vacant"],
            ["reserved", "Reserved"],
            ["occupied", "Occupied"],
          ].map(([f, l]) => (
            <button
              className={filter === f ? "selected" : ""}
              onClick={() => setFilter(f)}
              key={f}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="seat-map-grid">
          {seats.map((s) => (
            <button
              key={s.number}
              aria-label={`${s.number}, ${s.status}`}
              className={`map-seat ${s.status} ${selected?.number === s.number ? "focused" : ""}`}
              onClick={() => setSelected(s)}
            >
              {s.number.replace(hall, "")}
            </button>
          ))}
        </div>
        {selected && (
          <div className="seat-detail">
            <span
              className={`legend-dot ${selected.status === "vacant" ? "green" : selected.status === "reserved" ? "yellow" : "red"}`}
            />
            <div>
              <b>
                {selected.number} ·{" "}
                {selected.status[0].toUpperCase() + selected.status.slice(1)}
              </b>
              <small>
                {selected.studentName
                  ? `Current occupant: ${selected.studentName}`
                  : selected.status === "vacant"
                    ? "Ready for admission"
                    : "Seat reserved"}
              </small>
            </div>
            {selected.status === "vacant" && (
              <button
                onClick={() => {
                  if (onChoose) onChoose(selected);
                  onClose();
                }}
              >
                {onChoose ? "Use seat" : "Done"}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
