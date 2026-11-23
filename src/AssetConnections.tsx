import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AssetBroker } from '../shared/assets';

type Connection = {
  id: string;
  personalId: string;
  color: number;
  path: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
};

export function AssetConnections({
  broker,
  children,
}: {
  broker: AssetBroker;
  children: ReactNode;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState({ width: 0, height: 0, connections: [] as Connection[] });
  const connected = broker.companyLaptops.some((company) =>
    broker.personalLaptops.some((personal) => personal.id === company.personalLaptopId),
  );

  useLayoutEffect(() => {
    const element = board.current!;
    const personalCards = new Map(
      Array.from(element.querySelectorAll<HTMLElement>('[data-personal-id]'), (card) => [
        card.dataset.personalId!,
        card,
      ]),
    );
    const companyCards = new Map(
      Array.from(element.querySelectorAll<HTMLElement>('[data-company-id]'), (card) => [
        card.dataset.companyId!,
        card,
      ]),
    );
    const sources = broker.personalLaptops.filter((personal) =>
      broker.companyLaptops.some((company) => company.personalLaptopId === personal.id),
    );
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      const connections: Connection[] = [];
      for (const company of broker.companyLaptops) {
        const personalId = company.personalLaptopId;
        const personal = personalId && personalCards.get(personalId)?.getBoundingClientRect();
        const target = companyCards.get(company.id)?.getBoundingClientRect();
        if (!personalId || !personal || !target) continue;
        const sourceIndex = sources.findIndex((source) => source.id === personalId);
        const sideBySide = target.left > personal.right;
        const start = {
          x: (sideBySide ? personal.right : personal.left) - bounds.left,
          y: personal.top + personal.height / 2 - bounds.top,
        };
        const end = {
          x: target.left - bounds.left,
          y: target.top + target.height / 2 - bounds.top,
        };
        const middle = (start.x + end.x) / 2;
        // On narrow screens, route around the cards in the reserved left gutter.
        // Connections from the same personal laptop share a lane and color.
        const lane = sources.length === 1 ? 12 : 6 + (sourceIndex * 12) / (sources.length - 1);
        const path = sideBySide
          ? `M ${start.x} ${start.y} C ${middle} ${start.y}, ${middle} ${end.y}, ${end.x} ${end.y}`
          : `M ${start.x} ${start.y} H ${lane + 8} Q ${lane} ${start.y} ${lane} ${start.y + 8} V ${end.y - 8} Q ${lane} ${end.y} ${lane + 8} ${end.y} H ${end.x}`;
        connections.push({ id: company.id, personalId, color: sourceIndex % 4, path, start, end });
      }
      setDrawing({ width: bounds.width, height: bounds.height, connections });
    };
    let active = true;
    let frame = 0;
    const schedule = () => {
      if (!active) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    // A card can move its siblings without changing the board's total size.
    for (const card of [...personalCards.values(), ...companyCards.values()])
      observer.observe(card);
    window.addEventListener('resize', schedule);
    void document.fonts.ready.then(schedule);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [broker]);

  return (
    <div ref={board} className={`asset-columns${connected ? ' has-connections' : ''}`}>
      {children}
      {drawing.connections.length > 0 && (
        <svg
          className="asset-connector-layer"
          viewBox={`0 0 ${drawing.width} ${drawing.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          {drawing.connections.map((connection) => (
            <g
              key={connection.id}
              className="asset-connector"
              data-personal-laptop={connection.personalId}
              data-company-laptop={connection.id}
              data-color={connection.color}
            >
              <path className="asset-connector-halo" d={connection.path} />
              <path className="asset-connector-path" d={connection.path} />
              <circle cx={connection.start.x} cy={connection.start.y} r={3.5} />
              <circle cx={connection.end.x} cy={connection.end.y} r={3.5} />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
