/** Scans the elements of a page, or of a part of it, for shadow roots.
 *
 * There is no selector for "has a shadow root": each host candidate has to be checked.
 * On large pages this is too slow for one task, so a scan can stop after any chunk
 * and resume later. `registry.ts` decides what to scan and for how long. */

import { kHostCandidateSelector } from "./hosts";
import { CHUNK_SIZE } from "./scheduler";

type Scan = {
  scope: ParentNode;
  selector: string;
  /** Queried lazily: this can take a few ms on its own */
  candidates?: NodeListOf<Element>;
  cursor: number;
};

export type HostScanner = {
  readonly pending: boolean;
  add: (scope: ParentNode, selector?: string) => void;
  process: (deadline: number) => void;
};

export const createHostScanner = (onCandidate: (el: Element) => void): HostScanner => {
  const scans: Scan[] = [];

  const processChunk = (scan: Scan, candidates: NodeListOf<Element>) => {
    const end = Math.min(scan.cursor + CHUNK_SIZE, candidates.length);
    while (scan.cursor < end) onCandidate(candidates[scan.cursor++]);
    /** Processing a candidate may add other scans, never before this one */
    if (scan.cursor >= candidates.length) scans.shift();
  };

  /** One step at a time, so that `process` can read the clock between steps */
  const processNext = (scan: Scan) => {
    if (!scan.candidates) scan.candidates = scan.scope.querySelectorAll(scan.selector);
    else processChunk(scan, scan.candidates);
  };

  return {
    get pending() {
      return scans.length > 0;
    },
    add: (scope, selector = kHostCandidateSelector) => scans.push({ scope, selector, cursor: 0 }),
    process: (deadline) => {
      while (scans.length > 0 && performance.now() < deadline) processNext(scans[0]);
    },
  };
};
