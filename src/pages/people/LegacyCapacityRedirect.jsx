import { Navigate, useLocation } from "react-router-dom";
import { legacyCapacityUrl } from "@/lib/capacityEngineNavigation";

/** A antiga "Capacidade e cobertura" agora é a página Capacidade: leva para a aba equivalente. */
export default function LegacyCapacityRedirect() {
  const { search } = useLocation();
  return <Navigate to={legacyCapacityUrl(search)} replace />;
}
