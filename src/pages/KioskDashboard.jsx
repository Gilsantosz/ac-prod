import Dashboard from '@/pages/Dashboard';

/** The TV header owns all navigation/fullscreen/refresh controls in one place. */
export default function KioskDashboard() {
  return <div className="leoflow-workspace report-tv-shell productivity-tv-shell w-screen min-h-screen bg-background text-foreground">
    <Dashboard kioskModeOverride />
  </div>;
}
