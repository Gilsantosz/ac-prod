import { createContext, useContext } from 'react';
import { ResponsiveContainer } from 'recharts';

export const ResizablePanelContext = createContext(false);

/** Charts follow the measured height inside the dashboard grid and TV frames. */
export default function PanelResponsiveContainer({ height, ...props }) {
  const resizable = useContext(ResizablePanelContext);
  return <ResponsiveContainer {...props} height={resizable ? '100%' : height} />;
}
