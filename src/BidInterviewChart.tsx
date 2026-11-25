import { useId, useState } from 'react';
import {
  buildMemberAnalytics,
  type MemberAnalytics,
  type ProfileAnalytics,
} from '../shared/profile-analytics';
import { bidChartSources as sources, chartPercentage as percentage } from './bid-chart-sources';
import { useAuth } from './hooks';
import './bid-interview-chart.css';

export function BidInterviewChart({
  data,
  admins,
  showAdminFilter,
  groupByAdmin,
  onGroupByAdminChange,
  interviewScale,
  onInterviewScaleChange,
}: {
  data: ProfileAnalytics;
  admins: { id: string; name: string }[];
  showAdminFilter: boolean;
  groupByAdmin: boolean;
  onGroupByAdminChange: (group: boolean) => void;
  interviewScale: number;
  onInterviewScaleChange: (scale: number) => void;
}) {
  const id = useId();
  const { user } = useAuth();
  const teams = new Map<
    string,
    { id: string; name: string; profiles: ProfileAnalytics['profiles'] }
  >();
  for (const profile of data.profiles) {
    const team = teams.get(profile.adminId) ?? {
      id: profile.adminId,
      name: profile.adminName,
      profiles: [],
    };
    team.profiles.push(profile);
    teams.set(team.id, team);
  }
  const groups = [...teams.values()]
    .map((team) => ({
      ...team,
      members: buildMemberAnalytics(team.profiles).filter(
        (member) => user?.role === 'SUPER_ADMIN' || member.id !== team.id,
      ),
    }))
    .filter((team) => team.members.length);
  for (const admin of admins) {
    let team = groups.find((group) => group.id === admin.id);
    if (!team) {
      team = { id: admin.id, name: admin.name, profiles: [], members: [] };
      groups.push(team);
    }
    if (!team.members.some((member) => member.id === admin.id))
      team.members.push({
        id: admin.id,
        name: admin.name,
        adminName: admin.name,
        bids: 0,
        interviews: 0,
        ownBids: 0,
        bidderBids: 0,
        selfInterviews: 0,
        candidateInterviews: 0,
      });
  }
  for (const team of groups)
    team.members.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  groups.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const members = groups
    .flatMap((team) => team.members)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const totals = members.reduce(
    (sum, member) => ({
      bids: sum.bids + member.bids,
      interviews: sum.interviews + member.interviews,
    }),
    { bids: 0, interviews: 0 },
  );

  return (
    <div className="bid-interview-chart">
      <div className="bid-chart-heading">
        <dl className="bid-chart-totals" aria-label="Bid and interview totals">
          <div>
            <dt>Total bids</dt>
            <dd className="bid-chart-bid-total">{totals.bids.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Total interviews</dt>
            <dd className="bid-chart-interview-total">{totals.interviews.toLocaleString()}</dd>
          </div>
        </dl>
        {showAdminFilter && (
          <label className="bid-chart-scale">
            <span>Chart view</span>
            <select
              aria-label="Chart view"
              value={groupByAdmin ? 'admin' : 'all'}
              onChange={(event) => onGroupByAdminChange(event.target.value === 'admin')}
            >
              <option value="all">All</option>
              <option value="admin">By admin</option>
            </select>
          </label>
        )}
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
        Two bars per person. Percentages show each source’s share of that person’s bids or
        interviews. Select a person for exact counts.
      </p>
      {members.length ? (
        groupByAdmin ? (
          groups.map((team) => (
            <TeamBidChart
              key={team.id}
              name={team.name}
              members={team.members}
              interviewScale={interviewScale}
              descriptionId={`${id}-description`}
              scaleNoteId={`${id}-scale-note`}
            />
          ))
        ) : (
          <TeamBidChart
            name="All members"
            members={members}
            interviewScale={interviewScale}
            descriptionId={`${id}-description`}
            scaleNoteId={`${id}-scale-note`}
          />
        )
      ) : (
        <p className="bid-chart-note">No members to display for this selection.</p>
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

function TeamBidChart({
  name,
  members,
  interviewScale,
  descriptionId,
  scaleNoteId,
}: {
  name: string;
  members: MemberAnalytics[];
  interviewScale: number;
  descriptionId: string;
  scaleNoteId: string;
}) {
  const id = useId();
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
    <section className="bid-chart-team" aria-label={`${name} team`}>
      <h3>{name}</h3>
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
          aria-label={`Bid and interview counts for ${name}`}
          aria-describedby={`${descriptionId} ${scaleNoteId}`}
          tabIndex={0}
        >
          <div className="bid-chart-plot" style={{ minWidth: members.length * 112 }}>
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
    </section>
  );
}
