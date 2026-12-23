/** Scans the elements of a page, or of a part of it, for shadow roots.
 *
 * There is no selector for "has a shadow root": each host candidate has to be checked.
 * On large pages this is too slow for one task, so a scan can stop after any chunk
 * and resume later. `registry.ts` decides what to scan and for how long. */

import { kHostCandidateSelector } from "./hosts";
import type { TimeBudget } from "./scheduler";
import { CHUNK_SIZE } from "./scheduler";

type Scan = {
  /** Tree or element to search */
  scope: ParentNode;
  /** What to look for in it */
  selector: string;
  /** Queried lazily: this can take a few ms on its own */
  candidates?: ArrayLike<Element>;
  /** Index of the next candidate to check: a scan can take several slices */
  cursor: number;
};

export interface HostScanner {
  /** Whether some scans are not finished */
  readonly pending: boolean;
  /** Looks for all host candidates by default */
  add: (scope: ParentNode, selector?: string) => void;
  /** Scans while there is time. Call again to resume */
  process: (hasTime: TimeBudget) => void;
}

export const createHostScanner = (onCandidate: (el: Element) => void): HostScanner => {
  const scans: Scan[] = [];

  const processChunk = (scan: Scan, candidates: ArrayLike<Element>) => {
    const start = scan.cursor;
    const end = Math.min(start + CHUNK_SIZE, candidates.length);
    scan.cursor = end; /** Set first: see `createIdleScheduler` for errors */

    for (let idx = start; idx < end; idx++) onCandidate(candidates[idx]);
    /** Processing a candidate may add other scans, never before this one */
    if (end === candidates.length) scans.shift();
  };

  /** One step at a time, so that `process` can read the clock between steps */
  const processNext = (scan: Scan) => {
    if (scan.candidates) return processChunk(scan, scan.candidates);
    /** Removed while waiting for its turn: scanned again if it is added back */
    if (!scan.scope.isConnected) return void scans.shift();
    scan.candidates = []; /** Set first, as above */
    scan.candidates = scan.scope.querySelectorAll(scan.selector);
  };

  return {
    get pending() {
      return scans.length > 0;
    },
    add: (scope, selector = kHostCandidateSelector) => scans.push({ scope, selector, cursor: 0 }),
    process: (hasTime) => {
      while (scans.length > 0 && hasTime()) processNext(scans[0]);
    },
  };
};
