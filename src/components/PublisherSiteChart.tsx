import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { valueTicks } from "@/lib/publisher/metrics";
import { type SiteBucket, verdictColors, verdictNames } from "@/lib/stats/dashboard";
import type { Verdict } from "@/lib/stats/signals";

const whole = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact" });
const axisText = { fill: "var(--publisher-muted)", fontSize: 12 };

type Segment = { x?: number; y?: number; width?: number; height?: number; fill?: string };
/** Leaves a 2px gap above a segment that can spare it, and keeps the thinnest visible as a sliver. */
function Segment({ x = 0, y = 0, width = 0, height = 0, fill }: Segment) {
  const size = Math.abs(height);
  if (!size) return <g />;
  const gap = size > 4 ? 2 : 0;
  return <rect x={x} y={y + gap} width={width} height={Math.max(size - gap, 1.5)} rx={1.5} fill={fill} />;
}

type Hovered = { active?: boolean; payload?: ReadonlyArray<{ payload?: SiteBucket }> };
function Readout({ active, payload, shown, when }: Hovered & { shown: Verdict[]; when: (at: number) => string }) {
  const bucket = payload?.[0]?.payload;
  if (!active || !bucket) return null;
  const visitors = shown.reduce((sum, verdict) => sum + bucket.visitors[verdict], 0);
  const views = shown.reduce((sum, verdict) => sum + bucket.views[verdict], 0);
  return (
    <div className="publisher-chart-tooltip">
      <strong>{whole.format(visitors)}</strong>
      <span>
        {visitors === 1 ? "visitor" : "visitors"}, {whole.format(views)} {views === 1 ? "page view" : "page views"}
      </span>
      {shown.length > 1 && (
        <ul>
          {shown.map((verdict) => (
            <li key={verdict}>
              <i style={{ background: verdictColors[verdict] }} />
              <b>{whole.format(bucket.visitors[verdict])}</b>
              <span>{verdictNames[verdict]}</span>
            </li>
          ))}
        </ul>
      )}
      <small>{when(bucket.at)}</small>
    </div>
  );
}

/** Visitors in each hour or day, stacked by verdict. Separate hours and days draw as bars: nothing joins them. */
export default function PublisherSiteChart({
  series,
  shown,
  hourly,
}: {
  series: SiteBucket[];
  shown: Verdict[];
  hourly: boolean;
}) {
  const tick = new Intl.DateTimeFormat(undefined, hourly ? { hour: "numeric" } : { month: "short", day: "numeric" });
  const full = new Intl.DateTimeFormat(
    undefined,
    hourly
      ? { weekday: "short", hour: "numeric", minute: "2-digit" }
      : { weekday: "short", month: "short", day: "numeric" },
  );
  const highest = Math.max(
    ...series.map((bucket) => shown.reduce((sum, verdict) => sum + bucket.visitors[verdict], 0)),
  );
  // the same round steps as the Analytics tab's charts
  const values = valueTicks(Math.max(highest, 3));
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
      <BarChart data={series} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} stroke="var(--publisher-line)" />
        <XAxis
          dataKey="at"
          tickFormatter={(at: number) => tick.format(at)}
          tick={axisText}
          tickLine={false}
          axisLine={{ stroke: "var(--publisher-line)" }}
          minTickGap={24}
          interval="preserveStartEnd"
        />
        <YAxis
          domain={[0, values.at(-1)!]}
          ticks={values}
          tickFormatter={(value: number) => compact.format(value)}
          tick={axisText}
          tickLine={false}
          axisLine={false}
          width={44}
        />
        <Tooltip
          cursor={{ fill: "var(--publisher-wash)" }}
          isAnimationActive={false}
          content={(hovered) => <Readout {...hovered} shown={shown} when={(at) => full.format(at)} />}
        />
        {shown.map((verdict) => (
          <Bar
            key={verdict}
            stackId="verdicts"
            dataKey={`visitors.${verdict}`}
            name={verdictNames[verdict]}
            fill={verdictColors[verdict]}
            shape={Segment}
            maxBarSize={28}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
