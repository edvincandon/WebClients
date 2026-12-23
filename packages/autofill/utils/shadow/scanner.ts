import { kCustomHostSelector, kHostSelector } from "./hosts";

/** Elements checked before looking at the clock */
const CHUNK_SIZE = 32;

/** Asking for a closed root costs 1us on Chrome. Above this size, only ask the elements which
 * are likely to have one. The others are resolved when the user interacts with them. */
const LARGE_SCAN = 10_000;

type Scan = {
  scope: ParentNode;
  selector: string;
  /** Queried lazily unless provided: this can take a few ms on its own */
  hosts?: NodeListOf<Element>;
  openOnly: boolean;
  cursor: number;
};

export type HostScanner = {
  readonly pending: boolean;
  add: (scope: ParentNode, selector?: string, hosts?: NodeListOf<Element>) => void;
  process: (until: number) => void;
};

/** Goes through the possible hosts of a document, root or element. Can be interrupted. */
export const createHostScanner = (onHost: (el: Element, options: { openOnly: boolean }) => void): HostScanner => {
  const scans: Scan[] = [];

  const createScan = (scope: ParentNode, selector: string, hosts?: NodeListOf<Element>): Scan => ({ scope, selector, hosts, openOnly: false, cursor: 0 });

  const isLargeScan = ({ hosts, openOnly, selector }: Scan) => !openOnly && selector === kHostSelector && hosts!.length > LARGE_SCAN;

  const splitScan = (scan: Scan) => {
    scan.openOnly = true;
    scans.unshift(createScan(scan.scope, kCustomHostSelector), createScan(scan.scope, ":empty"));
  };

  const processChunk = (scan: Scan, hosts: NodeListOf<Element>) => {
    const end = Math.min(scan.cursor + CHUNK_SIZE, hosts.length);
    while (scan.cursor < end) onHost(hosts[scan.cursor++], scan);
    /** Checking a host may add other scans, never before this one */
    if (scan.cursor >= hosts.length) scans.shift();
  };

  const processNext = (scan: Scan) => {
    if (!scan.hosts) scan.hosts = scan.scope.querySelectorAll(scan.selector);
    else if (isLargeScan(scan)) splitScan(scan);
    else processChunk(scan, scan.hosts);
  };

  return {
    get pending() {
      return scans.length > 0;
    },
    add: (scope, selector = kHostSelector, hosts) => scans.push(createScan(scope, selector, hosts)),
    process: (until) => {
      while (scans.length > 0 && performance.now() < until) processNext(scans[0]);
    },
  };
};
