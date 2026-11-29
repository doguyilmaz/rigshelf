import type { TextDiff } from 'effect';
import type { ReactNode } from 'react';

/** Unified line diff: removed lines are the current copy, added lines the incoming one. */
export function DiffHunks({ hunks }: { hunks: readonly TextDiff.Hunk[] }): ReactNode {
  return (
    <pre className="rs-diff-body">
      {hunks.map((hunk) => (
        <span key={`${hunk.beforeStart}-${hunk.afterStart}`} className="rs-hunk">
          <span className="rs-hunk-head">
            @@ −{hunk.beforeStart},{hunk.beforeLines} +{hunk.afterStart},{hunk.afterLines} @@
          </span>
          {hunk.lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are static and never reorder
            <span key={`${hunk.beforeStart}-${index}`} data-op={line._tag}>
              {line._tag === 'Insert' ? '+ ' : line._tag === 'Delete' ? '− ' : '  '}
              {line.text}
            </span>
          ))}
        </span>
      ))}
    </pre>
  );
}
