import { createContext, useContext } from 'react';
import { ResponsiveContainer } from 'recharts';

export const ResizablePanelContext = createContext(false);

/** Charts use the panel's measured height only inside the editable dashboard grid. */
export default function PanelResponsiveContainer({ height, ...props }) {
  const resizable = useContext(ResizablePanelContext);
  return <ResponsiveContainer {...props} height={resizable ? '100%' : height} />;
}
