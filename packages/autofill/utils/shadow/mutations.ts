/** Records gone through before looking at the clock */
const CHUNK_SIZE = 16;

type MutationBatch = {
  records: MutationRecord[];
  cursor: number;
  /** Position in the order of events */
  seq: number;
  /** Target of the last record. Most records of a burst share the same one */
  target: Node | null;
  skipped: boolean;
};

type MutationQueueOptions = {
  onAdded: (el: Element) => void;
  onTarget?: (target: Node) => void;
};

type MutationQueueState = {
  batches: MutationBatch[];
  size: number;
  seq: number;
  /** Element -> last batch received when its subtree was gone through */
  visited: WeakMap<Node, number>;
};

export type MutationQueue = {
  readonly size: number;
  push: (records: MutationRecord[]) => void;
  process: (until: number) => void;
  /** Returns the records left, unread */
  clear: () => MutationRecord[];
};

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;

/** Mutation records are expensive to read, on Firefox above all: they are queued as they come,
 * to be read when there is time for it. By then, most turn out to be redundant. */
export const createMutationQueue = ({ onAdded, onTarget }: MutationQueueOptions): MutationQueue => {
  const state: MutationQueueState = { batches: [], size: 0, seq: 0, visited: new WeakMap() };

  /** Going through an element covers all of the mutations received until then */
  const isCovered = (node: Node, seq: number) => (state.visited.get(node) ?? -1) >= seq;

  const processAdded = (node: Node, seq: number) => {
    if (!isElement(node) || !node.isConnected || isCovered(node, seq)) return;
    if (node.firstElementChild) state.visited.set(node, state.seq);
    onAdded(node);
  };

  const processTarget = (batch: MutationBatch, target: Node) => {
    batch.target = target;
    batch.skipped = !target.isConnected || isCovered(target, batch.seq);
    if (target.isConnected) onTarget?.(target);
  };

  const processChunk = (batch: MutationBatch) => {
    const end = Math.min(batch.cursor + CHUNK_SIZE, batch.records.length);

    while (batch.cursor < end) {
      const record = batch.records[batch.cursor++];
      const { target } = record;
      if (target !== batch.target) processTarget(batch, target);
      if (!batch.skipped) record.addedNodes.forEach((node) => processAdded(node, batch.seq));
    }

    if (batch.cursor >= batch.records.length) {
      state.batches.shift();
      state.size -= batch.records.length;
    }
  };

  return {
    get size() {
      return state.size;
    },

    push: (records) => {
      state.batches.push({ records, cursor: 0, seq: ++state.seq, target: null, skipped: false });
      state.size += records.length;
    },

    process: (until) => {
      while (state.batches.length > 0 && performance.now() < until) processChunk(state.batches[0]);
    },

    clear: () => {
      const records = state.batches.flatMap((batch) => batch.records);
      state.batches = [];
      state.size = 0;
      return records;
    },
  };
};
