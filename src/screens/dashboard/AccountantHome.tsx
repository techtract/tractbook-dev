import BottomNav from "../../components/BottomNav"
import AppHeader from "../../components/AppHeader"
import Daybook from "./Daybook"

// The accountant sees the same Daybook as the owner, read only: no "New invoice", no "Scan receipt",
// no "Manage access". Every link still goes through the accountant guard, so a blocked page stays blocked.
export default function AccountantHome() {
  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide md:max-w-none! mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-5 pt-4 pb-28 md:px-0 md:pt-0 md:pb-0">
        <AppHeader />
        <Daybook readOnly />
      </div>
      <BottomNav active="dashboard" />
    </div>
  )
}
