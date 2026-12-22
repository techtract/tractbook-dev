import Account from "./screens/account/Account"
import Security from "./screens/account/Security"
import About from "./screens/account/About"
import Billing from "./screens/account/Billing"
import Payments from "./screens/payments/Payments"
import Legal from "./screens/account/Legal"
import Feedback from "./screens/account/Feedback"
import Verify2FA from "./screens/auth/Verify2FA"
import { Routes, Route, Navigate } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import AuthOnlyRoute from "./components/AuthOnlyRoute";
import AutoLock from "./components/AutoLock";
import Welcome from "./screens/onboarding/Welcome";
import BookDemo from "./screens/onboarding/BookDemo";
import SignUp from "./screens/onboarding/SignUp";
import SignIn from "./screens/onboarding/SignIn";
import ForgotPassword from "./screens/onboarding/ForgotPassword";
import ResetPassword from "./screens/onboarding/ResetPassword";
import VerifyPhone from "./screens/onboarding/VerifyPhone";
import VerifyCode from "./screens/onboarding/VerifyCode";
import Loading from "./screens/onboarding/Loading";
import RoleSelect from "./screens/onboarding/RoleSelect";
import BusinessInfo from "./screens/onboarding/BusinessInfo";
import TaxDetails from "./screens/onboarding/TaxDetails";
import Industry from "./screens/onboarding/Industry";
import BusinessContext from "./screens/onboarding/BusinessContext";
import InviteAccountant from "./screens/onboarding/InviteAccountant";
import ChoosePlan from "./screens/onboarding/ChoosePlan";
import DashboardRouter from "./screens/dashboard/DashboardRouter";
import AcceptInvite from "./screens/invite/AcceptInvite";
import AccountantGuard from "./components/AccountantGuard";
import AuthLinkNotice from "./components/AuthLinkNotice";
import ComingSoon from "./screens/onboarding/ComingSoon";
import AuthCallback from "./screens/onboarding/AuthCallback";
import CustomersList from "./screens/sales/CustomersList";
import AddCustomer from "./screens/sales/AddCustomer";
import CustomerDetail from "./screens/sales/CustomerDetail";
import CreateEstimate from "./screens/sales/CreateEstimate";
import EstimateDashboard from "./screens/sales/EstimateDashboard";
import EditBusiness from "./screens/sales/EditBusiness";
import EstimateDetail from "./screens/sales/EstimateDetail";
import InvoiceDashboard from "./screens/sales/InvoiceDashboard";
import CreateInvoice from "./screens/sales/CreateInvoice";
import InvoiceDetail from "./screens/sales/InvoiceDetail";
import SendInvoice from "./screens/sales/SendInvoice";
import PrintInvoice from "./screens/sales/PrintInvoice";
import ScanReceipt from "./screens/ocr/ScanReceipt";
import OCRDocuments from "./screens/ocr/OCRDocuments";
import OCRInsights from "./screens/ocr/OCRInsights";
import ReviewReceipt from "./screens/ocr/ReviewReceipt";
import OCRDocumentDetail from "./screens/ocr/OCRDocumentDetail";
import OCRCategories from "./screens/ocr/OCRCategories";
import OCRVendors from "./screens/ocr/OCRVendors";
import SendEstimate from "./screens/sales/SendEstimate";
import PrintEstimate from "./screens/sales/PrintEstimate";
import RecordPayment from "./screens/sales/RecordPayment";
import ReceivePayment from "./screens/sales/ReceivePayment";
import PublicDocument from "./screens/public/PublicDocument";
import BankConnections from "./screens/banking/BankConnections";
import BankTransactions from "./screens/banking/BankTransactions";
import ImportStatement from "./screens/banking/ImportStatement";
import ImportHistory from "./screens/banking/ImportHistory";
import ImportDetail from "./screens/banking/ImportDetail";
import AccountingHub from "./screens/accounting/AccountingHub";
import ChartOfAccounts from "./screens/accounting/ChartOfAccounts";
import JournalEntries from "./screens/accounting/JournalEntries";
import AuditLog from "./screens/accounting/AuditLog";
import JournalEntryForm from "./screens/accounting/JournalEntryForm";
import GeneralLedger from "./screens/accounting/GeneralLedger";
import Reports from "./screens/accounting/Reports";
import BalanceSheetReport from "./screens/accounting/reports/BalanceSheetReport";
import IncomeStatementReport from "./screens/accounting/reports/IncomeStatementReport";
import NotesReport from "./screens/accounting/reports/NotesReport";
import TrialBalanceReport from "./screens/accounting/reports/TrialBalanceReport";
import Agents from "./screens/agents/Agents";

function App() {
  return (
    <>
    <AutoLock />
    <AuthLinkNotice />
    <Routes>
      {/* Public â€” no session required */}
      <Route path="/" element={<Welcome />} />
      <Route path="/sign-up" element={<SignUp />} />
      <Route path="/book-a-demo" element={<BookDemo />} />
      <Route path="/login" element={<SignIn />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/view/:type/:token" element={<PublicDocument />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route path="/verify-2fa" element={<Verify2FA />} />

      {/* Auth-only â€” onboarding flow, reachable BEFORE a business exists */}
      <Route element={<AuthOnlyRoute />}>
        <Route path="/verify-phone" element={<VerifyPhone />} />
        <Route path="/loading" element={<Loading />} />
        <Route path="/verify-code" element={<VerifyCode />} />
        <Route path="/role" element={<RoleSelect />} />
        <Route path="/business-info" element={<BusinessInfo />} />
        <Route path="/tax-details" element={<TaxDetails />} />
        <Route path="/industry" element={<Industry />} />
        <Route path="/business-context" element={<BusinessContext />} />
        <Route path="/invite-accountant" element={<InviteAccountant />} />
        <Route path="/plan" element={<ChoosePlan />} />
      </Route>

      {/* Protected â€” requires a real logged-in session AND an active business */}
      <Route element={<ProtectedRoute />}>
       <Route element={<AccountantGuard />}>
        <Route path="/dashboard" element={<DashboardRouter />} />
        <Route path="/account" element={<Account />} />
        <Route path="/account/security" element={<Security />} />
        <Route path="/account/about" element={<About />} />
        <Route path="/billing" element={<Billing />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/account/legal" element={<Legal />} />
        <Route path="/account/feedback" element={<Feedback />} />
        <Route path="/coming-soon/:feature" element={<ComingSoon />} />
        <Route path="/customers" element={<CustomersList />} />
        <Route path="/customers/new" element={<AddCustomer />} />
        <Route path="/customers/:id" element={<CustomerDetail />} />
        <Route path="/estimates/new" element={<CreateEstimate />} />
        <Route path="/estimates" element={<EstimateDashboard />} />
        <Route path="/estimates/:id" element={<EstimateDetail />} />
        <Route path="/estimates/:id/edit" element={<CreateEstimate />} />
        <Route path="/estimates/:id/send" element={<SendEstimate />} />
        <Route path="/estimates/:id/print" element={<PrintEstimate />} />
        <Route path="/estimates/:id/payment" element={<RecordPayment />} />
        <Route path="/business" element={<EditBusiness />} />
        <Route path="/invoices" element={<InvoiceDashboard />} />
        <Route path="/invoices/new" element={<CreateInvoice />} />
        <Route path="/invoices/:id/edit" element={<CreateInvoice />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/invoices/:id/send" element={<SendInvoice />} />
        <Route path="/invoices/:id/print" element={<PrintInvoice />} />
        <Route path="/invoices/:id/payment" element={<ReceivePayment />} />
        <Route path="/ocr" element={<OCRDocuments />} />
        <Route path="/ocr/insights" element={<OCRInsights />} />
        <Route path="/ocr/categories" element={<OCRCategories />} />
        <Route path="/ocr/vendors" element={<OCRVendors />} />
        <Route path="/ocr/scan" element={<ScanReceipt />} />
        <Route path="/ocr/review" element={<ReviewReceipt />} />
        <Route path="/ocr/:id" element={<OCRDocumentDetail />} />
        <Route path="/banking" element={<BankConnections />} />
        <Route path="/banking/transactions" element={<BankTransactions />} />
        <Route path="/banking/import" element={<ImportStatement />} />
        <Route path="/banking/imports" element={<ImportHistory />} />
        <Route path="/banking/imports/:id" element={<ImportDetail />} />
        <Route path="/accounting" element={<AccountingHub />} />
        <Route path="/accounting/chart-of-accounts" element={<ChartOfAccounts />} />
        <Route path="/accounting/journal-entries" element={<JournalEntries />} />
        <Route path="/accounting/audit-log" element={<AuditLog />} />
        <Route path="/accounting/journal-entries/new" element={<JournalEntryForm />} />
        <Route path="/accounting/general-ledger" element={<GeneralLedger />} />
        <Route path="/accounting/reports" element={<Reports />} />
        <Route path="/accounting/reports/balance-sheet" element={<BalanceSheetReport />} />
        <Route path="/accounting/reports/income-statement" element={<IncomeStatementReport />} />
        <Route path="/accounting/reports/notes" element={<NotesReport />} />
        <Route path="/accounting/reports/trial-balance" element={<TrialBalanceReport />} />
        <Route path="/agents" element={<Agents />} />
       </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}

export default App;




