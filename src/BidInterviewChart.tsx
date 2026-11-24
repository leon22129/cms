import { useId, useState } from 'react';
import { buildMemberAnalytics, type ProfileAnalytics } from '../shared/profile-analytics';
import './bid-interview-chart.css';

const sources = [
  { key: 'ownBids', label: 'Own bids', total: 'bids' },
  { key: 'bidderBids', label: "Bidder's bids", total: 'bids' },
  { key: 'selfInterviews', label: 'Self interviews', total: 'interviews' },
  { key: 'candidateInterviews', label: 'Candidate interviews', total: 'interviews' },
] as const;

function percentage(value: number, total: number) {
  return `${(total ? (value / total) * 100 : 0).toLocaleString(undefined, {
    maximumFractionDigits: 1,
  })}%`;
}

export function BidInterviewChart({
  data,
  interviewScale,
  onInterviewScaleChange,
}: {
  data: ProfileAnalytics;
  interviewScale: number;
  onInterviewScaleChange: (scale: number) => void;
}) {
  const id = useId();
  const members = buildMemberAnalytics(data.profiles);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = members.find((member) => member.id === selectedId) ?? members[0];
  const scaledCount = (count: number, metric: 'bids' | 'interviews') =>
    count * (metric === 'interviews' ? interviewScale : 1);
  const maximum = Math.max(
    1,
    ...members.flatMap((member) => [member.bids, scaledCount(member.interviews, 'interviews')]),
  );
  const magnitude = 10 ** Math.floor(Math.log10(maximum / 5));
  const step = Math.max(1, [1, 2, 5, 10].find((n) => n * magnitude >= maximum / 5)! * magnitude);
  const ceiling = Math.ceil(maximum / step) * step;
  const ticks = Array.from({ length: ceiling / step + 1 }, (_, i) => i * step);
  const describe = (member: (typeof members)[number]) =>
    `${member.name}, ${member.adminName}: ${member.bids.toLocaleString()} bids, ${member.interviews.toLocaleString()} interviews. ${sources
      .map(
        (source) =>
          `${source.label}: ${member[source.key].toLocaleString()} (${percentage(member[source.key], member[source.total])})`,
      )
      .join('; ')}.`;

  return (
    <div className="bid-interview-chart">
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
        Two bars per member. Percentages show each source’s share of that member’s bids or
        interviews. Select a member for exact counts.
      </p>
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
          aria-label="Bid and interview counts by member"
          aria-describedby={`${id}-description ${id}-scale-note`}
          tabIndex={0}
        >
          <div className="bid-chart-plot" style={{ minWidth: members.length * 156 }}>
            <div className="bid-chart-grid" aria-hidden="true">
              {ticks.map((tick) => (
                <span key={tick} style={{ bottom: `${(tick / ceiling) * 100}%` }} />
              ))}
            </div>
            <div className="bid-chart-members">
              {members.map((member) => (
                <button
                  type="button"
                  key={member.id}
                  data-owner-id={member.id}
                  className="bid-chart-member"
                  aria-label={describe(member)}
                  aria-pressed={selected?.id === member.id}
                  aria-controls={`${id}-detail`}
                  onMouseEnter={() => setSelectedId(member.id)}
                  onFocus={() => setSelectedId(member.id)}
                  onClick={() => setSelectedId(member.id)}
                >
                  <span className="bid-chart-bars" aria-hidden="true">
                    {(['bids', 'interviews'] as const).map((metric) => (
                      <span
                        key={metric}
                        className={`bid-chart-bar ${metric}`}
                        data-total={member[metric]}
                        style={{
                          height: `${(scaledCount(member[metric], metric) / ceiling) * 100}%`,
                        }}
                      >
                        <span className="bid-chart-bar-total">
                          {member[metric].toLocaleString()}
                        </span>
                        {sources
                          .filter((source) => source.total === metric)
                          .map((source) => (
                            <span
                              key={source.key}
                              className={`bid-chart-segment ${source.key}`}
                              style={{
                                height: `${member[metric] ? (member[source.key] / member[metric]) * 100 : 0}%`,
                              }}
                            >
                              {(scaledCount(member[source.key], metric) / ceiling) * 280 >= 24 && (
                                <span>{percentage(member[source.key], member[metric])}</span>
                              )}
                            </span>
                          ))}
                      </span>
                    ))}
                  </span>
                  <span className="bid-chart-member-name">{member.name}</span>
                  <span className="bid-chart-member-team">{member.adminName}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="bid-chart-x-title" aria-hidden="true">
        Members
      </div>
      {selected && (
        <section
          className="bid-chart-detail"
          id={`${id}-detail`}
          aria-label="Selected member breakdown"
        >
          <div className="bid-chart-detail-heading">
            <strong>{selected.name}</strong>
            <span>{selected.adminName}</span>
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
