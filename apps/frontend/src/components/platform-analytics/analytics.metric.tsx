import { FC, ReactNode } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface AnalyticsBreakdownItem {
  label: string;
  values: Array<{ label: string; total: string | number }>;
}

// A metric as the analytics endpoints return it
export interface AnalyticsMetric {
  label: string;
  data: Array<{ total: string | number; date: string }>;
  percentageChange?: number;
  average?: boolean;
  ratio?: boolean;
  notDaily?: boolean;
  aggregation?: 'sum' | 'average' | 'latest';
  breakdowns?: AnalyticsBreakdownItem[];
  total?: string;
  previous?: { total: string; from: string; to: string };
}

// A metric with a point per day can drive the chart, a period total can't
export const isSeries = (metric: AnalyticsMetric) =>
  (metric.data?.length || 0) > 1 && !metric.notDaily;

// The metric's value for the whole period. The service sends it as `total`,
// a response cached before it did gets the same rule here.
export const metricTotal = (metric: AnalyticsMetric): number => {
  if (metric.total !== undefined && metric.total !== '') {
    return Number(metric.total) || 0;
  }

  const values = (metric.data || [])
    .map((point) => Number(point.total))
    .filter((point) => Number.isFinite(point));
  if (!values.length) {
    return 0;
  }

  if (metric.aggregation === 'latest') {
    return values[values.length - 1];
  }

  const sum = values.reduce((all, point) => all + point, 0);
  return metric.average || metric.aggregation === 'average'
    ? sum / values.length
    : sum;
};

// 284K in tiles and lists, the exact value in titles and tooltips
export const formatMetric = (
  value: number,
  metric: Pick<AnalyticsMetric, 'average' | 'ratio'>,
  compact = true
) => {
  // a 0-1 ratio is shown as a percentage
  if (metric.ratio) {
    return `${(Number(value || 0) * 100).toFixed(2)}%`;
  }
  if (metric.average) {
    return `${Number(value || 0).toFixed(2)}%`;
  }

  return new Intl.NumberFormat(
    undefined,
    compact
      ? { notation: 'compact', maximumFractionDigits: 1 }
      : { maximumFractionDigits: 2 }
  ).format(value || 0);
};

// The line under a tile's value: the change against the previous period
// when the platform gave one, otherwise what the value means
const TileContext: FC<{ metric: AnalyticsMetric; value: number }> = ({
  metric,
  value,
}) => {
  const t = useT();
  const previous = metric.previous ? Number(metric.previous.total) : 0;

  if (metric.previous && previous) {
    const change = ((value - previous) / previous) * 100;
    return (
      <>
        <span
          className={clsx(
            'inline-flex items-center gap-[2px] px-[6px] rounded-[6px] font-[600] whitespace-nowrap shrink-0',
            change >= 0
              ? 'text-[#32d583] bg-[#32d583]/10'
              : 'text-[#f97066] bg-[#f97066]/10'
          )}
        >
          {change >= 0 ? '▲' : '▼'}{' '}
          {Math.abs(change) >= 1000 ? '>999' : Math.abs(change).toFixed(1)}%
        </span>
        <span
          className="truncate"
          title={`${metric.previous.from} - ${metric.previous.to}`}
        >
          {t('analytics_vs_previous', 'vs. {{value}}', {
            value: formatMetric(previous, metric),
          })}
        </span>
      </>
    );
  }

  if (isSeries(metric)) {
    if (metric.aggregation === 'latest') {
      return <>{t('analytics_latest', 'Latest value')}</>;
    }
    if (metric.average) {
      return <>{t('analytics_average', 'Average')}</>;
    }
    if (metric.aggregation === 'average') {
      return <>{t('analytics_average_per_day', 'Average per day')}</>;
    }
    return (
      <>
        {t('analytics_per_day', '{{value}} per day', {
          value: formatMetric(value / metric.data.length, metric),
        })}
      </>
    );
  }

  // the biggest part of the first split, when the metric has one
  const parts = metric.breakdowns?.[0]?.values || [];
  const sum = parts.reduce((all, part) => all + (Number(part.total) || 0), 0);
  const biggest = [...parts].sort(
    (a, b) => (Number(b.total) || 0) - (Number(a.total) || 0)
  )[0];
  if (biggest && sum) {
    const share = Math.round(((Number(biggest.total) || 0) / sum) * 100);
    return <>{`${biggest.label} ${share}%`}</>;
  }

  return null;
};

// One headline number. A metric with a point per day is a button that shows
// itself in the chart. A page with its own formats (money) gives the value
// and the line under it.
export const MetricTile: FC<{
  metric: AnalyticsMetric;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
  display?: { value: string; title?: string; context?: ReactNode };
}> = ({ metric, selected, onClick, className: extraClassName, display }) => {
  const value = metricTotal(metric);
  const className = clsx(
    extraClassName,
    'relative flex flex-col gap-[6px] p-[16px] min-w-0 text-start bg-newTableHeader',
    onClick && 'cursor-pointer transition-colors hover:bg-boxHover',
    selected && 'bg-boxHover'
  );

  const content = (
    <>
      <div className="text-[12px] font-[500] uppercase tracking-[0.04em] text-textItemBlur truncate">
        {metric.label}
      </div>
      <div
        className="text-[26px] leading-[32px] font-[600] tabular-nums truncate"
        title={
          display
            ? display.title || display.value
            : formatMetric(value, metric, false)
        }
      >
        {display?.value || formatMetric(value, metric)}
      </div>
      <div className="flex items-center gap-[6px] min-h-[18px] text-[12px] text-textItemBlur min-w-0">
        {display ? (
          <span className="truncate">{display.context}</span>
        ) : (
          <TileContext metric={metric} value={value} />
        )}
      </div>
      {selected && (
        <div className="absolute start-0 end-0 bottom-0 h-[2px] bg-btnPrimary" />
      )}
    </>
  );

  return onClick ? (
    <button type="button" onClick={onClick} className={className}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
};
