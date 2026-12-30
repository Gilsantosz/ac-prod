import { shownCellText } from '@/lib/cellNames';
import { useId } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

const COLORS = ['#38bdf8', '#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2', '#dc2626', '#ca8a04', '#4f46e5', '#059669'];

// data: [{ day, [cellName]: value, ... }] ; cells: string[]
export default function TrendLineChart({ title, icon: Icon, data, cells, unit = '%' }) {
  const id = `report-trend-${useId().replace(/:/g, '')}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {Icon && <Icon className="w-4 h-4 text-muted-foreground" />}
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={340}>
          <LineChart data={data} margin={{ top: 5, right: 16, left: 0, bottom: 0 }}>
            <defs>{cells.map((cell, index) => <ChartGradientStops key={cell} id={`${id}-${index}`} color={COLORS[index % COLORS.length]} viewport />)}</defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke="#94a3b8" />
            <YAxis width={58} tick={{ fontSize: 11 }} stroke="#94a3b8" tickFormatter={value => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${unit === '%' ? '%' : ''}`} />
            <Tooltip itemStyle={{ color: 'hsl(var(--foreground))' }} contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, color: 'hsl(var(--foreground))' }} formatter={(v) => (v == null ? '—' : `${v}${unit}`)} labelFormatter={(d) => `Dia ${d}`} />
            <Legend wrapperStyle={{ fontSize: 12 }} payload={cells.map((cell, index) => ({ id: cell, value: shownCellText(cell), type: 'line', color: COLORS[index % COLORS.length] }))} />
            {cells.map((cell, i) => (
              <Line
                key={cell}
                type="monotone"
                dataKey={cell}
                name={shownCellText(cell)}
                stroke={`url(#${id}-${i})`}
                strokeWidth={2}
                dot={false}
                connectNulls
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
