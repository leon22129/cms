import { formatBrokerAddress } from '../shared/assets';
import type { BrokerOption } from '../shared/types';
import { pool } from './db';
import { HttpError } from './data';

export async function resolveJobBroker(
  input: { laptopBrokerId?: string | null; laptopAddress: string },
  previous?: { laptop_broker_id?: string | null },
) {
  let brokerId = input.laptopBrokerId;
  if (brokerId === undefined) {
    // Older open forms send only the label. Resolve a unique selection, or keep
    // an existing link if a broker was renamed while that form was open.
    const matches = input.laptopAddress
      ? (
          await pool.query<{ id: string }>(
            `SELECT id FROM asset_brokers
             WHERE name || ' - ' || COALESCE(NULLIF(location,''),'Location not added')=$1`,
            [input.laptopAddress],
          )
        ).rows
      : [];
    brokerId = !input.laptopAddress
      ? null
      : matches.length === 1
        ? matches[0].id
        : previous?.laptop_broker_id || null;
  }
  if (!brokerId) return { laptopBrokerId: null, laptopAddress: input.laptopAddress };
  const broker = (
    await pool.query<BrokerOption>('SELECT id,name,location FROM asset_brokers WHERE id=$1', [
      brokerId,
    ])
  ).rows[0];
  if (!broker)
    throw new HttpError(400, 'This broker is no longer available. Choose another broker.');
  return { laptopBrokerId: broker.id, laptopAddress: formatBrokerAddress(broker) };
}
