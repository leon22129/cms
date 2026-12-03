import { type CSSProperties, useId, useState } from 'react';
import type { ProfileAnalytics } from '../shared/profile-analytics';
import { formatDate } from '../shared/time';
import { bidChartSources as sources, chartPercentage as percentage } from './bid-chart-sources';
import './bid-interview-chart.css';

export function DailyBidInterviewChart({
  data,
  interviewScale,
  onInterviewScaleChange,
}: {
  data: ProfileAnalytics;
  interviewScale: number;
  onInterviewScaleChange: (scale: number) => void;
}) {
  const id = useId();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const selected =
    data.series.find((day) => day.period === selectedDate) ??
    data.series.find((day) => day.bids || day.interviews) ??
    data.series[0];
  const scaledCount = (count: number, metric: 'bids' | 'interviews') =>
    count * (metric === 'interviews' ? interviewScale : 1);
  const maximum = Math.max(
    1,
    ...data.series.flatMap((day) => [day.bids, scaledCount(day.interviews, 'interviews')]),
  );
  const magnitude = 10 ** Math.floor(Math.log10(maximum / 5));
  const step = Math.max(1, [1, 2, 5, 10].find((n) => n * magnitude >= maximum / 5)! * magnitude);
  const ceiling = Math.ceil(maximum / step) * step;
  const ticks = Array.from({ length: ceiling / step + 1 }, (_, i) => i * step);
  const fullDate = (date: string) => formatDate(date, { dateStyle: 'full' });
  const dayCount = data.series.length;
  const dense = dayCount > 14;
  const dayWidth = dayCount > 24 ? 38 : dense ? 52 : dayCount > 7 ? 72 : 112;
  const barWidth = dayCount > 24 ? 10 : dense ? 16 : dayCount > 7 ? 24 : 38;
  const barGap = dayCount > 24 ? 3 : dense ? 5 : dayCount > 7 ? 6 : 8;
  const plotStyle = {
    minWidth: Math.max(320, dayCount * dayWidth),
    '--daily-chart-day-width': `${dayWidth}px`,
    '--daily-chart-bar-width': `${barWidth}px`,
    '--daily-chart-bar-gap': `${barGap}px`,
    '--daily-chart-label-size': dense ? '11px' : '13px',
    '--daily-chart-total-display': dense ? 'none' : 'block',
    '--daily-chart-year-display': dense ? 'none' : 'block',
  } as CSSProperties;
  const describe = (day: ProfileAnalytics['series'][number]) =>
    `${fullDate(day.period)}: ${day.bids.toLocaleString()} bids, ${day.interviews.toLocaleString()} interviews. ${sources
      .map(
        (source) =>
          `${source.label}: ${day[source.key].toLocaleString()} (${percentage(day[source.key], day[source.total])})`,
      )
      .join('; ')}.`;

  return (
    <div className="bid-interview-chart daily-bid-interview-chart">
      <div className="bid-chart-heading">
        <dl className="bid-chart-totals" aria-label="Bid and interview totals">
          <div>
            <dt>Total bids</dt>
            <dd className="bid-chart-bid-total">{data.totals.bids.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Total interviews</dt>
            <dd className="bid-chart-interview-total">{data.totals.interviews.toLocaleString()}</dd>
          </div>
        </dl>
        <label className="bid-chart-scale">
          <span>Interview bar scale</span>
          <select
            aria-label="Interview bar scale"
            value={interviewScale}
            onChange={(event) => onInterviewScaleChange(Number(event.target.value))}
            aria-describedby={`${id}-scale-note`}
          >
            <option value={1}>1× (actual)</option>
            <option value={10}>10×</option>
            <option value={20}>20×</option>
          </select>
        </label>
        <ul className="bid-chart-legend" aria-label="Chart legend">
          {sources.map((source) => (
            <li key={source.key}>
              <span className={`bid-chart-swatch ${source.key}`} aria-hidden="true" />
              {source.label}
            </li>
          ))}
        </ul>
      </div>
      <p className="bid-chart-note" id={`${id}-scale-note`}>
        <strong>Interview bars ×{interviewScale}.</strong> 1 interview = {interviewScale} chart
        units. Labels and percentages use actual counts.
      </p>
      <p className="bid-chart-note" id={`${id}-description`}>
        Two bars per date. Percentages show each source’s share of that day’s bids or interviews.
        Select a date for exact counts. Scroll to see more dates.
      </p>
      {data.totals.bids === 0 && data.totals.interviews === 0 && (
        <p className="bid-chart-note">No bids or interviews in this date range.</p>
      )}
      <div className="bid-chart-axes">
        <div className="bid-chart-y-axis" aria-hidden="true">
          <span className="bid-chart-axis-title">Scaled count</span>
          <div className="bid-chart-y-ticks">
            {ticks.map((tick) => (
              <span key={tick} style={{ bottom: `${(tick / ceiling) * 100}%` }}>
                {tick.toLocaleString()}
              </span>
            ))}
          </div>
        </div>
        <div
          className="bid-chart-scroll"
          role="region"
          aria-label="Daily bid and interview counts"
          aria-describedby={`${id}-description ${id}-scale-note`}
          tabIndex={0}
        >
          <div className="bid-chart-plot" style={plotStyle}>
            <div className="bid-chart-grid" aria-hidden="true">
              {ticks.map((tick) => (
                <span key={tick} style={{ bottom: `${(tick / ceiling) * 100}%` }} />
              ))}
            </div>
            <div className="bid-chart-members">
              {data.series.map((day) => (
                <button
                  type="button"
                  key={day.period}
                  data-date={day.period}
                  className="bid-chart-member bid-chart-day"
                  aria-label={describe(day)}
                  aria-pressed={selected?.period === day.period}
                  aria-controls={`${id}-detail`}
                  onMouseEnter={() => setSelectedDate(day.period)}
                  onFocus={() => setSelectedDate(day.period)}
                  onClick={() => setSelectedDate(day.period)}
                >
                  <span className="bid-chart-bars" aria-hidden="true">
                    {(['bids', 'interviews'] as const).map((metric) => (
                      <span
                        key={metric}
                        className={`bid-chart-bar ${metric}`}
                        data-total={day[metric]}
                        style={{ height: `${(scaledCount(day[metric], metric) / ceiling) * 100}%` }}
                      >
                        <span className="bid-chart-bar-total">{day[metric].toLocaleString()}</span>
                        {sources
                          .filter((source) => source.total === metric)
                          .map((source) => (
                            <span
                              key={source.key}
                              className={`bid-chart-segment ${source.key}`}
                              data-count={day[source.key]}
                              style={{
                                height: `${day[metric] ? (day[source.key] / day[metric]) * 100 : 0}%`,
                              }}
                            >
                              {(scaledCount(day[source.key], metric) / ceiling) * 280 >= 24 && (
                                <span>{percentage(day[source.key], day[metric])}</span>
                              )}
                            </span>
                          ))}
                      </span>
                    ))}
                  </span>
                  <span className="bid-chart-member-name" aria-hidden="true">
                    {formatDate(day.period, { month: 'short', day: 'numeric' })}
                  </span>
                  <span className="bid-chart-member-team" aria-hidden="true">
                    {day.period.slice(0, 4)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="bid-chart-x-title" aria-hidden="true">
        Date
      </div>
      {selected && (
        <section className="bid-chart-detail" id={`${id}-detail`} aria-label="Selected date counts">
          <div className="bid-chart-detail-heading">
            <strong>{fullDate(selected.period)}</strong>
          </div>
          <dl>
            {sources.map((source) => (
              <div key={source.key}>
                <dt>
                  <span className={`bid-chart-swatch ${source.key}`} aria-hidden="true" />
                  {source.label}
                </dt>
                <dd>
                  <strong>{selected[source.key].toLocaleString()}</strong>
                  <span>{percentage(selected[source.key], selected[source.total])}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <p className="bid-chart-note">
        Bid sources use each profile’s current bidder setting. Interviews count linked profiles in
        this report.
        {data.unlinkedInterviews > 0 &&
          ` ${data.unlinkedInterviews.toLocaleString()} unlinked interviews are excluded.`}
      </p>
    </div>
  );
}
