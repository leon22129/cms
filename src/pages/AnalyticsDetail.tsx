import { ArrowLeft } from 'lucide-react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import type { Options } from '../../shared/types';
import { PageHeader } from '../components';
import { useData } from '../hooks';
import { ProfileAnalyticsPanel } from '../ProfileAnalytics';

export function AnalyticsDetailPage() {
  const { ownerId } = useParams();
  const [params] = useSearchParams();
  const { data: options } = useData<Options>('/options');
  const owner = [...(options?.admins ?? []), ...(options?.users ?? [])].find(
    (member) => member.id === ownerId,
  );
  if (!ownerId) return <Navigate to="/analytics" replace />;
  return (
    <div className="bid-reports-page">
      <PageHeader
        eyebrow="Analytics"
        title={owner ? `${owner.name}'s analytics` : 'Person analytics'}
        description="Daily bid and interview counts across this person's profiles."
        actions={
          <Link className="btn btn-secondary" to={`/analytics?${params}`}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to analytics
          </Link>
        }
      />
      <ProfileAnalyticsPanel
        key={ownerId}
        memberId={ownerId}
        layout="daily-chart"
        showScope={false}
        showBidderFilter
      />
    </div>
  );
}
