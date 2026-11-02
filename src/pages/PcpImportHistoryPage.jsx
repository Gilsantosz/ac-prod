import PromobIntegration from './PromobIntegration';

// The standalone route and the legacy PCP tab share every read, permission,
// download, resume, image upload and deletion handler.
export default function PcpImportHistoryPage() {
  return <PromobIntegration historyOnly />;
}
