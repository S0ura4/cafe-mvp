import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import type { Perm } from "@app/shared";
import { qc, store } from "./lib";
import { AlertProvider } from "./alerts";
import { Shell } from "./shell";
import { ThemeSync } from "./theme";
import { homeFor, SessionProvider, useSession } from "./session";
import { Loading, ToastProvider } from "./ui";
import Login, { Signup } from "./pages/login";

const GuestMenu = lazy(() => import("./pages/guestmenu"));
const TableMenu = lazy(() => import("./pages/guestmenu").then((m) => ({ default: m.TableMenu })));
const Remarks = lazy(() => import("./pages/remarks"));
const QrMenu = lazy(() => import("./pages/qrmenu"));
const Tables = lazy(() => import("./pages/tables"));
const Order = lazy(() => import("./pages/order"));
const Kitchen = lazy(() => import("./pages/kitchen"));
const Billing = lazy(() => import("./pages/billing"));
const Bills = lazy(() => import("./pages/bills"));
const Receipt = lazy(() => import("./pages/receipt"));
const Menu = lazy(() => import("./pages/menu"));
const Stock = lazy(() => import("./pages/stock"));
const Reports = lazy(() => import("./pages/reports"));
const Dashboard = lazy(() => import("./pages/dashboard"));
const Expenses = lazy(() => import("./pages/expenses"));
const DayClose = lazy(() => import("./pages/dayclose"));
const Customers = lazy(() => import("./pages/customers"));
const Staff = lazy(() => import("./pages/staff"));
const Settings = lazy(() => import("./pages/settings"));
const Audit = lazy(() => import("./pages/audit"));
const Subscription = lazy(() => import("./pages/subscription"));
const RoomBoard = lazy(() => import("./pages/roomboard"));
const Reservations = lazy(() => import("./pages/reservations"));
const Folio = lazy(() => import("./pages/folio"));
const Guests = lazy(() => import("./pages/guests"));
const Housekeeping = lazy(() => import("./pages/housekeeping"));
const HotelSetup = lazy(() => import("./pages/hotelsetup"));
const NightAudit = lazy(() => import("./pages/nightaudit"));
const GuestRegister = lazy(() => import("./pages/guestregister"));

function Guard({ perm, mod, bare, children }: { perm?: Perm | Perm[]; mod?: "cafe" | "hotel"; bare?: boolean; children: ReactNode }) {
  const { can, outlet, me } = useSession();
  if (perm && !can(perm)) return <Navigate to={homeFor(me.user.role, outlet)} replace />;
  if (mod && !(mod === "cafe" ? outlet.cafe_enabled : outlet.hotel_enabled)) return <Navigate to={homeFor(me.user.role, outlet)} replace />;
  return <Suspense fallback={<Loading />}>{bare ? children : <Shell>{children}</Shell>}</Suspense>;
}

function Home() {
  const { me, outlet } = useSession();
  return <Navigate to={homeFor(me.user.role, outlet)} replace />;
}

function Authed({ children }: { children: ReactNode }) {
  return store.token ? <SessionProvider><ThemeSync /><AlertProvider>{children}</AlertProvider></SessionProvider> : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/t/:slug" element={<Suspense fallback={<Loading />}><TableMenu /></Suspense>} />
            <Route path="/m/:slug" element={<Suspense fallback={<Loading />}><GuestMenu /></Suspense>} />
            <Route path="/*" element={
              <Authed>
                <Routes>
                  <Route path="/" element={<Home />} />
                  <Route path="/dashboard" element={<Guard perm="reports.view"><Dashboard /></Guard>} />
                  <Route path="/tables" element={<Guard perm={["order.create", "tables.manage"]} mod="cafe" bare><Tables /></Guard>} />
                  <Route path="/order/:id" element={<Guard perm={["order.create", "bill.pay"]} mod="cafe" bare><Order /></Guard>} />
                  <Route path="/kitchen" element={<Guard perm="kitchen.view" mod="cafe" bare><Kitchen /></Guard>} />
                  <Route path="/billing" element={<Guard perm="bill.pay" mod="cafe"><Billing /></Guard>} />
                  <Route path="/billing/:id" element={<Guard perm="bill.pay" mod="cafe"><Billing /></Guard>} />
                  <Route path="/bills" element={<Guard perm={["bill.pay", "bill.reprint", "reports.view"]}><Bills /></Guard>} />
                  <Route path="/receipt/:id" element={<Guard perm={["bill.pay", "bill.reprint", "reports.view"]}><Receipt /></Guard>} />
                  <Route path="/menu" element={<Guard perm="menu.edit" mod="cafe"><Menu /></Guard>} />
                  <Route path="/remarks" element={<Guard perm="reports.view"><Remarks /></Guard>} />
                  <Route path="/qr-menu" element={<Guard perm={["menu.edit", "settings.manage"]} mod="cafe"><QrMenu /></Guard>} />
                  <Route path="/stock" element={<Guard perm={["stock.edit", "reports.view"]} mod="cafe"><Stock /></Guard>} />
                  <Route path="/reports" element={<Guard perm="reports.view"><Reports /></Guard>} />
                  <Route path="/expenses" element={<Guard perm="day.close"><Expenses /></Guard>} />
                  <Route path="/day-close" element={<Guard perm="day.close"><DayClose /></Guard>} />
                  <Route path="/customers" element={<Guard perm="customers.manage"><Customers /></Guard>} />
                  <Route path="/staff" element={<Guard perm="staff.manage"><Staff /></Guard>} />
                  <Route path="/settings" element={<Guard perm="settings.manage"><Settings /></Guard>} />
                  <Route path="/audit" element={<Guard perm="audit.view"><Audit /></Guard>} />
                  <Route path="/subscription" element={<Guard perm="subscription.manage"><Subscription /></Guard>} />
                  <Route path="/rooms" element={<Guard perm={["hotel.front", "hotel.manage"]} mod="hotel"><RoomBoard /></Guard>} />
                  <Route path="/reservations" element={<Guard perm={["hotel.front", "hotel.manage"]} mod="hotel"><Reservations /></Guard>} />
                  <Route path="/folio/:id" element={<Guard perm={["hotel.front", "hotel.manage", "bill.pay"]} mod="hotel"><Folio /></Guard>} />
                  <Route path="/guests" element={<Guard perm={["hotel.front", "hotel.manage"]} mod="hotel"><Guests /></Guard>} />
                  <Route path="/housekeeping" element={<Guard perm={["hotel.housekeeping", "hotel.front", "hotel.manage"]} mod="hotel"><Housekeeping /></Guard>} />
                  <Route path="/hotel-setup" element={<Guard perm="hotel.manage" mod="hotel"><HotelSetup /></Guard>} />
                  <Route path="/night-audit" element={<Guard perm={["hotel.manage", "day.close"]} mod="hotel"><NightAudit /></Guard>} />
                  <Route path="/guest-register" element={<Guard perm={["hotel.front", "hotel.manage"]} mod="hotel"><GuestRegister /></Guard>} />
                  <Route path="*" element={<Home />} />
                </Routes>
              </Authed>
            } />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
