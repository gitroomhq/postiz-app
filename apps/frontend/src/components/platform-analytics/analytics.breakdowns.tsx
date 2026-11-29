import { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  AnalyticsBreakdownItem,
  AnalyticsMetric,
  formatMetric,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';

// Categorical chart slots in a fixed order. The provider sends the parts of a
// split in a fixed order too, so a part keeps its color on every metric.
const chartColors = [
  'bg-newChart1',
  'bg-newChart2',
  'bg-newChart3',
  'bg-newChart4',
  'bg-newChart5',
  'bg-newChart6',
];

// the parts of a split are counts
const format = (value: number) => formatMetric(value, {});
const exact = (value: number) => formatMetric(value, {}, false);

// A whole of 2 to 4 parts: one thin bar with true widths, and its legend
const Meter: FC<{ breakdown: AnalyticsBreakdownItem }> = ({ breakdown }) => {
  const parts = breakdown.values
    .slice(0, chartColors.length)
    .map((part, slot) => ({
      label: part.label,
      total: Number(part.total) || 0,
      color: chartColors[slot],
    }))
    .filter((part) => part.total > 0);
  const sum = parts.reduce((all, part) => all + part.total, 0);

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex h-[8px] gap-[2px] rounded-full overflow-hidden">
        {parts.map((part) => (
          <div
            key={part.label}
            className={clsx('h-full', part.color)}
            style={{ flexGrow: part.total, flexBasis: 0 }}
          />
        ))}
      </div>
      <div className="flex flex-col gap-[10px]">
        {parts.map((part) => (
          <div
            key={part.label}
            className="flex items-center gap-[8px] text-[14px]"
          >
            <div
              className={clsx('w-[8px] h-[8px] rounded-full shrink-0', part.color)}
            />
            <div className="flex-1 truncate">{part.label}</div>
            <div className="tabular-nums" title={exact(part.total)}>
              {format(part.total)}
            </div>
            <div className="w-[44px] text-end tabular-nums text-textItemBlur">
              {Math.round((part.total / sum) * 100)}%
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// 5 parts or more: a ranked list, each bar as long as its part against the
// biggest one
const BarList: FC<{ breakdown: AnalyticsBreakdownItem }> = ({ breakdown }) => {
  const parts = breakdown.values
    .map((part) => ({ label: part.label, total: Number(part.total) || 0 }))
    .filter((part) => part.total > 0)
    .sort((a, b) => b.total - a.total);
  const max = parts[0]?.total || 1;

  return (
    <div className="flex flex-col gap-[4px]">
      {parts.map((part) => (
        <div
          key={part.label}
          className="relative flex items-center justify-between gap-[12px] h-[32px] px-[10px] text-[14px]"
        >
          <div
            className="absolute inset-y-0 start-0 rounded-[6px] bg-[#612bd3]/15"
            style={{ width: `${Math.max((part.total / max) * 100, 2)}%` }}
          />
          <div className="relative truncate">{part.label}</div>
          <div className="relative tabular-nums" title={exact(part.total)}>
            {format(part.total)}
          </div>
        </div>
      ))}
    </div>
  );
};

const BreakdownPanel: FC<{
  label: string;
  items: Array<{ metric: string; breakdown: AnalyticsBreakdownItem }>;
}> = ({ label, items }) => {
  const [current, setCurrent] = useState(0);
  // the metrics can change under the same panel (another range or channel)
  const index = current < items.length ? current : 0;
  const breakdown = items[index].breakdown;
  const parts = breakdown.values.filter((part) => Number(part.total) > 0);

  return (
    <div className="flex flex-col gap-[16px] h-full p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px] min-w-0">
      <div className="flex items-center justify-between gap-[12px] flex-wrap">
        <div className="text-[15px] font-[600]">{label}</div>
        {items.length > 1 && (
          <div className="flex flex-wrap p-[2px] border border-newTableBorder rounded-[8px] text-[12px] font-[500]">
            {items.map((item, position) => (
              <button
                type="button"
                key={item.metric}
                onClick={() => setCurrent(position)}
                className={clsx(
                  'px-[8px] py-[2px] rounded-[6px] transition-all',
                  position === index
                    ? 'text-textItemFocused bg-boxFocused'
                    : 'text-textItemBlur'
                )}
              >
                {item.metric}
              </button>
            ))}
          </div>
        )}
      </div>
      {parts.length <= 4 ? (
        <Meter breakdown={breakdown} />
      ) : (
        <BarList breakdown={breakdown} />
      )}
    </div>
  );
};

// The splits of the metrics, one panel per dimension (content type,
// audience, reaction...) with a toggle between the metrics it splits
export const BreakdownPanels: FC<{ metrics: AnalyticsMetric[] }> = ({
  metrics,
}) => {
  const panels = useMemo(() => {
    const byDimension = new Map<
      string,
      Array<{ metric: string; breakdown: AnalyticsBreakdownItem }>
    >();
    for (const metric of metrics) {
      for (const breakdown of metric.breakdowns || []) {
        if (!breakdown.values.some((part) => Number(part.total) > 0)) {
          continue;
        }
        byDimension.set(breakdown.label, [
          ...(byDimension.get(breakdown.label) || []),
          { metric: metric.label, breakdown },
        ]);
      }
    }
    return [...byDimension.entries()];
  }, [metrics]);

  if (!panels.length) {
    return null;
  }

  return (
    <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[16px]">
      {panels.map(([label, items]) => (
        <div
          key={label}
          className={clsx(panels.length === 1 && 'col-span-2 mobile:col-span-1')}
        >
          <BreakdownPanel label={label} items={items} />
        </div>
      ))}
    </div>
  );
};
