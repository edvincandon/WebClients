/** Queue of the mutations which are not processed yet.
 *
 * A page can add thousands of elements at once, and mutation records are expensive to
 * read. Observers only queue the records. The registry reads them when it has time: by
 * then, many are redundant. */

import type { TimeBudget } from "./scheduler";
import { CHUNK_SIZE } from "./scheduler";

type MutationBatch = {
  /** As received from the observer */
  records: MutationRecord[];
  /** Index of the next record to process: a batch can take several slices */
  cursor: number;
  /** Position in the order of events */
  seq: number;
  /** Target of the last record. Most records of a burst share the same one */
  target: Node | null;
  /** Whether records of this target can be skipped: it was removed, or visited since */
  redundant: boolean;
};

interface MutationQueueOptions {
  /** Called with every added element which is still in the page */
  onAdded: (el: Element) => void;
  /** Called when records have a new target, for the ones still in the page */
  onTarget?: (target: Node) => void;
}

type MutationQueueState = {
  /** Oldest first */
  batches: MutationBatch[];
  /** Number of records in these batches */
  size: number;
  /** `seq` of the last batch received */
  seq: number;
  /** Element -> last batch received when its subtree was gone through */
  visited: WeakMap<Node, number>;
};

export interface MutationQueue {
  /** Number of records in the queue */
  readonly size: number;
  /** Constant time, safe to call from an observer */
  push: (records: MutationRecord[]) => void;
  /** Processes records while there is time. Call again for the ones left */
  process: (hasTime: TimeBudget) => void;
  /** Returns the records of all batches not fully processed */
  clear: () => MutationRecord[];
}

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;

export const createMutationQueue = ({ onAdded, onTarget }: MutationQueueOptions): MutationQueue => {
  const state: MutationQueueState = { batches: [], size: 0, seq: 0, visited: new WeakMap() };

  /** `onAdded` scans the whole subtree of the element: skip the mutations of that
   * element received before the visit. Process the later ones. */
  const isVisitedSince = (node: Node, seq: number) => (state.visited.get(node) ?? -1) >= seq;

  const processAdded = (node: Node, seq: number) => {
    if (!isElement(node) || !node.isConnected || isVisitedSince(node, seq)) return;
    if (node.firstElementChild) state.visited.set(node, state.seq);
    onAdded(node);
  };

  /** Records with the same target usually follow each other: check the target once */
  const processTarget = (batch: MutationBatch, target: Node) => {
    batch.target = target;
    batch.redundant = !target.isConnected || isVisitedSince(target, batch.seq);
    if (target.isConnected) onTarget?.(target);
  };

  const processChunk = (batch: MutationBatch) => {
    const start = batch.cursor;
    const end = Math.min(start + CHUNK_SIZE, batch.records.length);
    batch.cursor = end; /** Set first: see `createIdleScheduler` for errors */

    for (const record of batch.records.slice(start, end)) {
      const { target } = record;
      if (target !== batch.target) processTarget(batch, target);
      if (!batch.redundant) record.addedNodes.forEach((node) => processAdded(node, batch.seq));
    }

    if (end === batch.records.length) {
      state.batches.shift();
      state.size -= batch.records.length;
    }
  };

  return {
    get size() {
      return state.size;
    },

    push: (records) => {
      state.batches.push({ records, cursor: 0, seq: ++state.seq, target: null, redundant: false });
      state.size += records.length;
    },

    process: (hasTime) => {
      while (state.batches.length > 0 && hasTime()) processChunk(state.batches[0]);
    },

    clear: () => {
      const records = state.batches.flatMap((batch) => batch.records);
      state.batches = [];
      state.size = 0;
      return records;
    },
  };
};
