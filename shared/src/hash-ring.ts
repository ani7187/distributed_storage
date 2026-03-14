import crypto from 'crypto';

export class ConsistentHashRing {
  private nodes: Map<string, string>; // hash -> nodeId
  private sortedHashes: string[];
  private virtualNodes: number;

  constructor(virtualNodes: number = 100) {
    this.nodes = new Map();
    this.sortedHashes = [];
    this.virtualNodes = virtualNodes;
  }

  private hash(key: string): string {
    return crypto.createHash('sha256').update(key).digest('hex');
  }

  public addNode(nodeId: string): void {
    for (let i = 0; i < this.virtualNodes; i++) {
      const vNodeKey = `${nodeId}#${i}`;
      const hash = this.hash(vNodeKey);
      this.nodes.set(hash, nodeId);
      this.sortedHashes.push(hash);
    }
    this.sortedHashes.sort();
  }

  public removeNode(nodeId: string): void {
    for (let i = 0; i < this.virtualNodes; i++) {
      const vNodeKey = `${nodeId}#${i}`;
      const hash = this.hash(vNodeKey);
      this.nodes.delete(hash);
    }
    this.sortedHashes = Array.from(this.nodes.keys()).sort();
  }

  public getNodes(key: string, count: number = 3): string[] {
    if (this.sortedHashes.length === 0) return [];

    const hash = this.hash(key);
    let idx = this.sortedHashes.findIndex(h => h >= hash);
    if (idx === -1) idx = 0; // Wrap around

    const selectedNodes = new Set<string>();
    
    // Iterate over the ring until we find enough distinct nodes
    // Or we have checked all virtual nodes
    let checked = 0;
    while (selectedNodes.size < count && checked < this.sortedHashes.length) {
      const currentHash = this.sortedHashes[(idx + checked) % this.sortedHashes.length];
      const nodeId = this.nodes.get(currentHash);
      if (nodeId) {
        selectedNodes.add(nodeId);
      }
      checked++;
    }

    return Array.from(selectedNodes);
  }
}
