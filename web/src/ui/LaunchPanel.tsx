import { useEffect, useState } from 'react';
import type { Launcher, LaunchReport } from '../universe/launcher';
import { formatDistance, formatDuration, formatSpeed } from './format';

/** Time between updates of the numbers, in milliseconds. */
const REFRESH = 60;

/** Says what will happen with the body that the user places, instead of the details. */
export function LaunchPanel({
  launcher,
  onAutomatic,
  onCancel,
}: {
  launcher: Launcher;
  /** Chooses a place without the pointer. */
  onAutomatic: () => void;
  onCancel: () => void;
}) {
  const [report, setReport] = useState<LaunchReport | null>(null);
  const [answers, setAnswers] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setReport(launcher.report);
      setAnswers(launcher.answers);
    }, REFRESH);
    return () => clearInterval(timer);
  }, [launcher]);
  return (
    <aside className="panel details launch" aria-label="Choose a place" data-paths={answers}>
      <p className="kind">New world</p>
      <h1>{report?.name ?? '…'}</h1>
      <ul className="gestures">
        <li aria-current={report && !report.thrown ? 'step' : undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16m0 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13M12 1.75a3 3 0 1 0 0 6 3 3 0 0 0 0-6" />
          </svg>
          <span>
            <strong>Click</strong> for a circular orbit
          </span>
        </li>
        <li aria-current={report?.thrown ? 'step' : undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M13 4h7v7h-1.7V6.9l-8.2 8.2a3.5 3.5 0 1 1-1.2-1.2l8.2-8.2H13z" />
          </svg>
          <span>
            <strong>Drag</strong> to launch it
          </span>
        </li>
      </ul>
      {report && (
        <dl>
          <div>
            <dt>From {report.reference}</dt>
            <dd>{formatDistance(report.distance)}</dd>
          </div>
          <div>
            <dt>Speed</dt>
            <dd>
              {formatSpeed(report.speed)}
              {report.thrown && report.ratio < 4 && (
                <small>{report.ratio.toFixed(2)} × a circular orbit</small>
              )}
            </dd>
          </div>
          <div>
            <dt>One orbit</dt>
            <dd>{report.period === null ? 'It does not return' : formatDuration(report.period)}</dd>
          </div>
          <div className={report.impact ? 'impact' : undefined}>
            {report.impact ? (
              <>
                <dt>
                  {report.impact.torn
                    ? 'Torn apart by'
                    : report.impact.captured
                      ? 'Falls into'
                      : 'Hits'}{' '}
                  {report.impact.name}
                </dt>
                <dd>
                  in {formatDuration(report.impact.time)}
                  <small>
                    {report.impact.torn
                      ? `${formatDistance(report.impact.distance)} away`
                      : report.impact.captured
                        ? 'and disappears'
                        : `at ${formatSpeed(report.impact.speed)}`}
                  </small>
                </dd>
              </>
            ) : (
              <>
                <dt>{report.closest ? `Closest to ${report.closest.name}` : 'Closest pass'}</dt>
                <dd>
                  {report.closest ? formatDistance(report.closest.distance) : 'None'}
                  {report.closest && <small>in {formatDuration(report.closest.time)}</small>}
                </dd>
              </>
            )}
          </div>
        </dl>
      )}
      <p className="field-problem" role="status">
        {report?.problem && `${report.problem}.`}
      </p>
      <p className="muted">
        Time waits. Turn the view with the right button or W A S D, and scroll to see more.
      </p>
      <p className="actions pair">
        <button type="button" className="primary" title="Choose a free place" onClick={onAutomatic}>
          Automatic
        </button>
        <button type="button" className="primary" onClick={onCancel}>
          Cancel
        </button>
      </p>
    </aside>
  );
}
