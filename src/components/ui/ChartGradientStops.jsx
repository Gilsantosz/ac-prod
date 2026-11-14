const gradientEnd = {
  horizontal: { x2: '100%', y2: '0%' },
  vertical: { x2: '0%', y2: '100%' },
  diagonal: { x2: '100%', y2: '100%' },
};

// Keep the series color recognizable in charts and their solid-color legends.
// Use userSpaceOnUse for flat lines whose own bounding box can have no height.
export default function ChartGradientStops({ id, color, direction = 'horizontal', viewport = false, fade = false }) {
  return (
    <linearGradient id={id} x1="0%" y1="0%" {...gradientEnd[direction]}
      gradientUnits={viewport ? 'userSpaceOnUse' : 'objectBoundingBox'}>
      <stop offset="0%" stopColor={color} stopOpacity={fade ? 0.22 : 1}
        style={fade ? undefined : { stopColor: `color-mix(in srgb, ${color} 80%, white)` }} />
      <stop offset="100%" stopColor={color} stopOpacity={fade ? 0.025 : 1}
        style={fade ? undefined : { stopColor: `color-mix(in srgb, ${color} 83%, black)` }} />
    </linearGradient>
  );
}
