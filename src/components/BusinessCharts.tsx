import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { TrendingUp, ArrowUpRight, ArrowDownLeft, Users, Layers } from 'lucide-react';

export interface TimeBucketPoint {
  label: string;
  online: number;
  offline: number;
  inwardCost: number;
  netProfit: number;
  unitsIn: number;
  unitsOut: number;
  count: number;
}

export interface ChannelSegment {
  label: string;
  value: number;
  color: string;
  sublabel: string;
}

export interface ProductFlowPoint {
  key: string;
  name: string;
  sku?: string;
  inwardQty: number;
  outwardQty: number;
  avgInwardPrice: number;
  avgOutwardPrice: number;
  unitSpread: number;
  currentStock: number | null;
}

export interface PartySummaryPoint {
  key: string;
  name: string;
  partyType: string;
  phone?: string;
  totalValue: number;
  unitsCount: number;
  txCount: number;
  onlineValue: number;
  offlineValue: number;
  pendingCredit: number;
}

const formatCompactINR = (val: number): string => {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
};

export const SalesAndProfitChart: React.FC<{ series: TimeBucketPoint[] }> = ({ series }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [visibleSeries, setVisibleSeries] = useState({
    online: true,
    offline: true,
    inwardCost: true,
    netProfit: true,
  });

  const maxMagnitude = Math.max(
    100,
    ...series.map((p) =>
      Math.max(
        visibleSeries.online ? p.online : 0,
        visibleSeries.offline ? p.offline : 0,
        visibleSeries.inwardCost ? p.inwardCost : 0,
        visibleSeries.netProfit ? Math.abs(p.netProfit) : 0,
        p.online + p.offline
      )
    )
  );

  // Build SVG profit line polyline coordinates in viewBox 0..1000 x 0..160
  const svgW = 1000;
  const svgH = 160;
  const padX = 28;
  const usableW = svgW - padX * 2;
  const stepX = series.length > 1 ? usableW / (series.length - 1) : 0;

  const profitPoints = series.map((p, idx) => {
    const x = series.length === 1 ? svgW / 2 : padX + idx * stepX;
    const ratio = Math.max(0, Math.min(1, p.netProfit / maxMagnitude));
    const y = svgH - 16 - ratio * (svgH - 36);
    return { x, y, val: p.netProfit };
  });

  const profitPathD =
    profitPoints.length > 1
      ? profitPoints.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
      : '';

  const profitPathLength = profitPoints.reduce((acc, pt, idx) => {
    if (idx === 0) return 0;
    const prev = profitPoints[idx - 1];
    return acc + Math.hypot(pt.x - prev.x, pt.y - prev.y);
  }, 0);

  const activePoint = hoveredIdx !== null ? series[hoveredIdx] : series[series.length - 1] || null;

  return (
    <div className="rounded-3xl border border-line bg-surface p-5 sm:p-6 shadow-sm flex flex-col justify-between">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-accent" />
            <h3 className="font-display text-base font-black text-ink">
              Online vs Offline Sales, Inward Cost &amp; Net Profit
            </h3>
          </div>
          <p className="text-xs text-muted mt-0.5">
            Hover any column to inspect breakdown across channels and cost margins
          </p>
        </div>

        {/* Toggleable Interactive Legend */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'online' as const, label: 'Online Sales', dot: 'bg-[#FF6A00]' },
            { key: 'offline' as const, label: 'Offline Sales', dot: 'bg-blue-500' },
            { key: 'inwardCost' as const, label: 'Inward Cost', dot: 'bg-purple-500' },
            { key: 'netProfit' as const, label: 'Profit Trend', dot: 'bg-emerald-500' },
          ].map((item) => {
            const active = visibleSeries[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  setVisibleSeries((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                  active
                    ? 'border-line bg-cloud text-ink shadow-xs'
                    : 'border-line/50 bg-transparent text-muted opacity-45'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${item.dot}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Inspected Snapshot Strip */}
      {activePoint && (
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-2xl border border-line bg-cloud/35 p-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Period</p>
            <p className="font-mono text-xs font-black text-ink mt-0.5">{activePoint.label}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#FF6A00]">Online</p>
            <p className="font-mono text-xs font-black text-ink mt-0.5">
              ₹{Math.round(activePoint.online).toLocaleString('en-IN')}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-blue-500">Offline</p>
            <p className="font-mono text-xs font-black text-ink mt-0.5">
              ₹{Math.round(activePoint.offline).toLocaleString('en-IN')}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-purple-500">Inward Cost</p>
            <p className="font-mono text-xs font-black text-ink mt-0.5">
              ₹{Math.round(activePoint.inwardCost).toLocaleString('en-IN')}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">Net Profit</p>
            <p
              className={`font-mono text-xs font-black mt-0.5 ${
                activePoint.netProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {activePoint.netProfit >= 0 ? '+' : ''}
              ₹{Math.round(activePoint.netProfit).toLocaleString('en-IN')}
            </p>
          </div>
        </div>
      )}

      {/* Animated Bars + Profit Curve */}
      {series.length === 0 ? (
        <div className="py-16 text-center text-xs text-muted">
          No sales or stock activity recorded in this window yet.
        </div>
      ) : (
        <div className="relative mt-5 pt-2">
          {/* Dashed Grid Guidelines */}
          <div className="relative h-52 flex items-end gap-1.5 sm:gap-2.5 px-1">
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
              {[1, 0.5, 0].map((tick) => (
                <div key={tick} className="flex items-center gap-2 border-b border-dashed border-line/60 pb-0.5">
                  <span className="font-mono text-[9px] text-muted w-11 shrink-0">
                    {formatCompactINR(maxMagnitude * tick)}
                  </span>
                </div>
              ))}
            </div>

            {/* Animated SVG Profit Polyline Overlay */}
            {visibleSeries.netProfit && profitPathD && (
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-x-0 top-2 bottom-6 h-[calc(100%-2rem)] w-full z-20 overflow-visible"
              >
                <motion.path
                  key={`profit-line-${series.map((s) => `${s.label}:${s.netProfit}`).join('|')}`}
                  d={profitPathD}
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={profitPathLength}
                  initial={{ strokeDashoffset: profitPathLength, opacity: 0.4 }}
                  animate={{ strokeDashoffset: 0, opacity: 1 }}
                  transition={{ duration: 0.9, ease: 'easeOut' }}
                />
                {profitPoints.map((pt, idx) => (
                  <motion.circle
                    key={`pt-${idx}`}
                    cx={pt.x}
                    cy={pt.y}
                    r={hoveredIdx === idx ? 6 : 3.5}
                    fill="#10B981"
                    stroke="var(--surface, #fff)"
                    strokeWidth="2"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ delay: 0.15 + idx * 0.04, duration: 0.25 }}
                  />
                ))}
              </svg>
            )}

            {/* Grouped Animated Column Bars */}
            <div className="relative z-10 flex-1 h-full flex items-end justify-between gap-1 sm:gap-2 pl-12">
              {series.map((point, idx) => {
                const onlinePct = Math.min(100, (point.online / maxMagnitude) * 100);
                const offlinePct = Math.min(100, (point.offline / maxMagnitude) * 100);
                const costPct = Math.min(100, (point.inwardCost / maxMagnitude) * 100);
                const isHovered = hoveredIdx === idx;

                return (
                  <div
                    key={point.label}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className={`flex-1 h-full flex flex-col justify-end items-center group cursor-pointer rounded-xl px-0.5 transition ${
                      isHovered ? 'bg-cloud/50' : ''
                    }`}
                  >
                    <div className="w-full flex-1 flex items-end justify-center gap-0.5 sm:gap-1 pb-1">
                      {visibleSeries.online && (
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${Math.max(point.online > 0 ? 4 : 0, onlinePct)}%` }}
                          transition={{ duration: 0.55, delay: idx * 0.03, ease: 'easeOut' }}
                          className="w-2 sm:w-3 rounded-t-md bg-gradient-to-t from-[#FF6A00] to-amber-400 shadow-xs"
                        />
                      )}
                      {visibleSeries.offline && (
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${Math.max(point.offline > 0 ? 4 : 0, offlinePct)}%` }}
                          transition={{ duration: 0.55, delay: idx * 0.03 + 0.04, ease: 'easeOut' }}
                          className="w-2 sm:w-3 rounded-t-md bg-gradient-to-t from-blue-600 to-cyan-400 shadow-xs"
                        />
                      )}
                      {visibleSeries.inwardCost && (
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${Math.max(point.inwardCost > 0 ? 4 : 0, costPct)}%` }}
                          transition={{ duration: 0.55, delay: idx * 0.03 + 0.08, ease: 'easeOut' }}
                          className="w-2 sm:w-3 rounded-t-md bg-gradient-to-t from-purple-600 to-fuchsia-400/80 shadow-xs"
                        />
                      )}
                    </div>
                    <span
                      className={`text-[9px] font-mono font-bold truncate max-w-full pb-1 transition ${
                        isHovered ? 'text-accent' : 'text-muted'
                      }`}
                    >
                      {point.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const ChannelSplitDonut: React.FC<{
  segments: ChannelSegment[];
  totalRevenue: number;
}> = ({ segments, totalRevenue }) => {
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0) || 1;

  let cumulativeFraction = 0;

  return (
    <div className="rounded-3xl border border-line bg-surface p-5 sm:p-6 shadow-sm flex flex-col justify-between">
      <div className="border-b border-line pb-4">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-accent" />
          <h3 className="font-display text-base font-black text-ink">Sales Channel Mix</h3>
        </div>
        <p className="text-xs text-muted mt-0.5">Online Paid, Website COD &amp; Offline Split</p>
      </div>

      <div className="my-5 flex items-center justify-center relative">
        <svg viewBox="0 0 160 160" className="h-44 w-44 -rotate-90">
          <circle
            cx="80"
            cy="80"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="16"
            className="text-cloud"
          />
          {segments.map((seg, idx) => {
            if (seg.value <= 0) return null;
            const fraction = seg.value / safeTotal;
            const dashLength = fraction * circumference;
            const dashOffset = -cumulativeFraction * circumference;
            cumulativeFraction += fraction;
            const isHovered = hoveredLabel === seg.label;

            return (
              <motion.circle
                key={seg.label}
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? 20 : 16}
                strokeLinecap="butt"
                strokeDasharray={`${dashLength} ${circumference}`}
                initial={{ strokeDashoffset: circumference }}
                animate={{ strokeDashoffset: dashOffset }}
                transition={{ duration: 0.8, delay: idx * 0.1, ease: 'easeOut' }}
                onMouseEnter={() => setHoveredLabel(seg.label)}
                onMouseLeave={() => setHoveredLabel(null)}
                className="cursor-pointer transition-all"
              />
            );
          })}
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted">
            {hoveredLabel || 'Combined Sales'}
          </span>
          <span className="font-mono text-lg font-black text-ink mt-0.5">
            {hoveredLabel
              ? formatCompactINR(segments.find((s) => s.label === hoveredLabel)?.value || 0)
              : formatCompactINR(totalRevenue)}
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        {segments.map((seg) => {
          const pct = totalRevenue > 0 ? Math.round((seg.value / safeTotal) * 100) : 0;
          return (
            <div
              key={seg.label}
              onMouseEnter={() => setHoveredLabel(seg.label)}
              onMouseLeave={() => setHoveredLabel(null)}
              className="flex items-center justify-between gap-2 rounded-xl border border-line/60 bg-cloud/30 px-3 py-2 text-xs hover:border-accent/40 transition cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <div className="truncate">
                  <p className="font-bold text-ink truncate">{seg.label}</p>
                  <p className="text-[10px] text-muted truncate">{seg.sublabel}</p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="font-mono font-bold text-ink">
                  ₹{Math.round(seg.value).toLocaleString('en-IN')}
                </p>
                <p className="font-mono text-[10px] text-muted">{pct}%</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const InwardOutwardStockChart: React.FC<{ items: ProductFlowPoint[] }> = ({ items }) => {
  const maxUnits = Math.max(1, ...items.flatMap((i) => [i.inwardQty, i.outwardQty]));

  return (
    <div className="rounded-3xl border border-line bg-surface p-5 sm:p-6 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-4">
        <div>
          <div className="flex items-center gap-2">
            <ArrowDownLeft className="h-4 w-4 text-purple-500" />
            <ArrowUpRight className="h-4 w-4 text-emerald-500 -ml-1" />
            <h3 className="font-display text-base font-black text-ink">
              Inward vs Outward Stock &amp; Unit Margin
            </h3>
          </div>
          <p className="text-xs text-muted mt-0.5">
            Units moved In vs Out alongside Inward Cost &amp; Outward Sell spread
          </p>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="py-12 text-center text-xs text-muted">
          Add inward/outward stock or receive orders to visualize product flow.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {items.slice(0, 6).map((item, idx) => {
            const inPct = (item.inwardQty / maxUnits) * 100;
            const outPct = (item.outwardQty / maxUnits) * 100;

            return (
              <div key={item.key} className="space-y-1.5 rounded-2xl border border-line/60 bg-cloud/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-ink truncate max-w-[200px] sm:max-w-[240px]">
                      {item.name}
                    </span>
                    {item.currentStock !== null && (
                      <span className="rounded-md bg-cloud px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted">
                        Stock: {item.currentStock}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono text-[10px]">
                    <span className="text-purple-500 font-bold">
                      In: ₹{Math.round(item.avgInwardPrice)}
                    </span>
                    <span className="text-muted">→</span>
                    <span className="text-ink font-bold">
                      Out: ₹{Math.round(item.avgOutwardPrice)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-black ${
                        item.unitSpread >= 0
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-500'
                      }`}
                    >
                      {item.unitSpread >= 0 ? '+' : ''}₹{Math.round(item.unitSpread)}/u
                    </span>
                  </div>
                </div>

                {/* Inward Bar */}
                <div className="flex items-center gap-2 text-[10px]">
                  <span className="w-16 font-semibold text-purple-500 shrink-0">
                    In (+{item.inwardQty})
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-cloud overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(item.inwardQty > 0 ? 3 : 0, inPct)}%` }}
                      transition={{ duration: 0.6, delay: idx * 0.06, ease: 'easeOut' }}
                      className="h-full rounded-full bg-gradient-to-r from-purple-500 to-indigo-400"
                    />
                  </div>
                </div>

                {/* Outward Bar */}
                <div className="flex items-center gap-2 text-[10px]">
                  <span className="w-16 font-semibold text-[#FF6A00] shrink-0">
                    Out (-{item.outwardQty})
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-cloud overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(item.outwardQty > 0 ? 3 : 0, outPct)}%` }}
                      transition={{ duration: 0.6, delay: idx * 0.06 + 0.05, ease: 'easeOut' }}
                      className="h-full rounded-full bg-gradient-to-r from-[#FF6A00] to-emerald-400"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const TopPartiesChart: React.FC<{
  parties: PartySummaryPoint[];
  onSelectParty?: (partyName: string) => void;
}> = ({ parties, onSelectParty }) => {
  const maxVal = Math.max(1, ...parties.map((p) => p.totalValue));

  return (
    <div className="rounded-3xl border border-line bg-surface p-5 sm:p-6 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-blue-500" />
            <h3 className="font-display text-base font-black text-ink">
              Top Buyers — &quot;Whom I Sold To&quot;
            </h3>
          </div>
          <p className="text-xs text-muted mt-0.5">
            Combined ranking across Online Storefront &amp; Offline / B2B Sales
          </p>
        </div>
      </div>

      {parties.length === 0 ? (
        <div className="py-12 text-center text-xs text-muted">
          Buyer insights appear automatically from online orders and offline sales entries.
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {parties.slice(0, 6).map((party, idx) => {
            const pct = (party.totalValue / maxVal) * 100;
            return (
              <div
                key={party.key}
                onClick={() => onSelectParty?.(party.name)}
                className="rounded-2xl border border-line/60 bg-cloud/20 p-3 hover:border-accent/40 transition cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent/15 font-mono text-[10px] font-black text-accent">
                      #{idx + 1}
                    </span>
                    <div className="truncate">
                      <span className="font-bold text-ink truncate block">{party.name}</span>
                      <div className="flex items-center gap-1.5 text-[10px] text-muted">
                        <span>{party.partyType}</span>
                        <span>•</span>
                        <span>{party.unitsCount} units</span>
                        <span>•</span>
                        <span>{party.txCount} {party.txCount === 1 ? 'bill' : 'bills'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="font-mono font-bold text-ink">
                      ₹{Math.round(party.totalValue).toLocaleString('en-IN')}
                    </p>
                    <div className="flex items-center justify-end gap-1 mt-0.5">
                      {party.onlineValue > 0 && (
                        <span className="rounded bg-[#FF6A00]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#FF6A00]">
                          Online
                        </span>
                      )}
                      {party.offlineValue > 0 && (
                        <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-bold text-blue-500">
                          Offline
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="h-2 w-full rounded-full bg-cloud overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.max(4, pct)}%` }}
                    transition={{ duration: 0.65, delay: idx * 0.06, ease: 'easeOut' }}
                    className="h-full rounded-full bg-gradient-to-r from-blue-500 via-accent to-amber-400"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
