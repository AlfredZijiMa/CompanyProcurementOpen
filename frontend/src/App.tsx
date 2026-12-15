import { useTranslation } from "./i18n/LocalizedText";
import { Navigate, Route, Routes } from "react-router-dom";
import { ProtectedRoute } from "./routes/ProtectedRoute";
import WorkMetadataProvider from "./features/workOrders/WorkMetadata";
import { lazy, Suspense } from "react";
import { Result, Spin } from "antd";
const InternalLayout = lazy(() => import("./layouts/InternalLayout"));
const DocumentLayout = lazy(() => import("./layouts/DocumentLayout"));

const BossApprovals = lazy(() => import("./features/workOrders/BossApprovals"));
const LoginPage = lazy(() => import("./features/auth/LoginPage"));
const DashboardPage = lazy(() => import("./features/workOrders/TaskInbox"));
const WorkMonitor = lazy(() =>
  import("./features/workOrders/TaskInbox").then((m) => ({ default: () => <m.default monitor /> })),
);
const WorkCenter = lazy(() =>
  import("./features/workOrders/WorkOrders").then((m) => ({ default: m.WorkHub })),
);
const PoAssociations = lazy(() => import("./features/workOrders/PoAssociations"));
const NewWorkOrder = lazy(() =>
  import("./features/workOrders/Inquiry").then((m) => ({ default: m.NewInquiry })),
);
const WorkOrderPage = lazy(() => import("./features/workOrders/WorkOrders"));
const WorkDocumentPage = lazy(() =>
  import("./features/workOrders/WorkOrders").then((m) => ({
    default: () => <m.default documentMode />,
  })),
);
const WorkspacePage = lazy(() => import("./features/workOrders/Workspace"));
const WorkConfiguration = lazy(() => import("./features/workOrders/Configuration"));
const WorkFileReview = lazy(() =>
  import("./features/workOrders/Configuration").then((m) => ({ default: m.WorkFileReview })),
);
const SupplierListPage = lazy(() => import("./features/suppliers/SupplierListPage"));
const AccountPage = lazy(() => import("./features/auth/AccountPage"));
const SupplierDirectoryPage = lazy(() => import("./features/suppliers/SupplierDirectoryPage"));
const AdminPage = lazy(() => import("./features/admin/AdminPage"));

export default function App() {
  const translateUi = useTranslation();

  return (
    <Suspense fallback={<Spin fullscreen />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<WorkMetadataProvider />}>
            <Route element={<ProtectedRoute permission="procurement.read" />}>
              <Route element={<DocumentLayout />}>
                <Route path="work-orders/:id/form" element={<WorkDocumentPage />} />
              </Route>
            </Route>
            <Route element={<InternalLayout />}>
              <Route path="account" element={<AccountPage />} />
              <Route element={<ProtectedRoute permission="admin.users" />}>
                <Route path="supplier-directory" element={<SupplierDirectoryPage />} />
                <Route path="work-monitor" element={<WorkMonitor />} />
                <Route path="modules/users" element={<AdminPage section="users" />} />
              </Route>
              <Route element={<ProtectedRoute permission="admin.roles" />}>
                <Route path="modules/roles" element={<AdminPage section="roles" />} />
              </Route>
              <Route element={<ProtectedRoute permission="admin.audit" />}>
                <Route path="modules/audit" element={<AdminPage section="audit" />} />
              </Route>
              <Route element={<ProtectedRoute permission="admin.settings" />}>
                <Route path="modules/settings" element={<Navigate to="/work-configuration" replace />} />
                <Route path="work-configuration" element={<WorkConfiguration />} />
                <Route path="work-file-review" element={<WorkFileReview />} />
              </Route>
              <Route element={<ProtectedRoute permission="dashboard.read" />}>
                <Route index element={<DashboardPage />} />
              </Route>
              <Route element={<ProtectedRoute permission="procurement.read" />}>
                <Route path="approvals" element={<BossApprovals />} />
                <Route path="work-orders" element={<WorkCenter />} />
                <Route path="po-associations" element={<PoAssociations />} />
                <Route path="work-orders/new" element={<NewWorkOrder />} />
                <Route path="work-orders/:id" element={<WorkOrderPage />} />
                <Route path="workspaces/:workspace" element={<WorkspacePage />} />
                <Route path="procurement/*" element={<Navigate to="/work-orders" replace />} />
              </Route>
              <Route element={<ProtectedRoute permission="suppliers.read" />}>
                <Route path="suppliers" element={<SupplierListPage />} />
              </Route>
              <Route path="*" element={<Result status="404" title={translateUi("找不到页面")} />} />
            </Route>
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
