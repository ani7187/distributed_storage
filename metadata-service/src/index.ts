import Fastify from 'fastify';
import cors from '@fastify/cors';
import { setupDb, setupRedis, setupAuth, ConsistentHashRing, nodes, files, fileReplicas, users } from '@storage/shared';
import { eq, and } from 'drizzle-orm';
import * as dotenv from 'dotenv';
dotenv.config();

const fastify = Fastify({ logger: true });

async function start() {
  await fastify.register(cors);
  
  const dbConnectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/storage';
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  const jwtSecret = process.env.JWT_SECRET || 'supersecret';

  const db = setupDb(dbConnectionString);
  const redis = await setupRedis(redisUrl);
  
  await setupAuth(fastify, jwtSecret);

  // Initialize hash ring
  const hashRing = new ConsistentHashRing();

  // On startup, we should sync active nodes from DB to HashRing
  const activeNodes = await db.select().from(nodes).where(eq(nodes.status, 'active'));
  for (const node of activeNodes) {
    hashRing.addNode(node.id);
  }

  // --- API Routes ---

  // Health check
  fastify.get('/health', async () => ({ status: 'ok' }));

  // Node registration
  fastify.post('/nodes/register', async (request, reply) => {
    const { address, capacity } = request.body as { address: string, capacity: number };
    const [newNode] = await db.insert(nodes).values({
      address, capacity, status: 'active', last_heartbeat: new Date()
    }).returning();
    
    hashRing.addNode(newNode.id);
    return newNode;
  });

  // Node heartbeat
  fastify.post('/nodes/:id/heartbeat', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { usedSpace } = request.body as { usedSpace: number };
    
    await db.update(nodes)
      .set({ last_heartbeat: new Date(), used_space: usedSpace, status: 'active' })
      .where(eq(nodes.id, id));
    
    return { status: 'ok' };
  });

  // File upload allocation
  // Find which nodes should store a new file
  fastify.post('/files/allocate', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { filename, size, hash } = request.body as { filename: string, size: number, hash: string };
    const user = (request as any).user;
    
    const [newFile] = await db.insert(files).values({
      owner_id: user.id,
      filename,
      size,
      hash,
      status: 'uploading'
    }).returning();

    // Consistent hashing to select 3 distinct nodes based on file hash
    const selectedNodes = hashRing.getNodes(hash, 3);
    
    if (selectedNodes.length < 2) { // Need at least 2 for quorum write
      reply.code(503).send({ error: 'Not enough active storage nodes available.' });
      return;
    }

    // Assign replicas
    for (const nodeId of selectedNodes) {
      await db.insert(fileReplicas).values({
        file_id: newFile.id,
        node_id: nodeId,
        status: 'syncing'
      });
    }

    // Get addresses for selected nodes
    const nodeAddresses = [];
    for (const id of selectedNodes) {
      const nodeRecord = await db.select().from(nodes).where(eq(nodes.id, id));
      if (nodeRecord.length > 0) nodeAddresses.push({ id, address: nodeRecord[0].address });
    }

    return { file: newFile, nodes: nodeAddresses };
  });

  // Mark file as ready
  fastify.post('/files/:id/ready', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    // Accept list of node IDs that successfully stored the file
    const { successNodeIds } = (request.body as any) || {};
    
    await db.update(files).set({ status: 'ready' }).where(eq(files.id, id));

    // Mark replicas as ready for nodes that actually stored the file
    if (successNodeIds && Array.isArray(successNodeIds) && successNodeIds.length > 0) {
      for (const nodeId of successNodeIds) {
        await db.update(fileReplicas)
          .set({ status: 'ready' })
          .where(and(eq(fileReplicas.file_id, id), eq(fileReplicas.node_id, nodeId)));
      }
    } else {
      // Fallback: mark ALL replicas as ready (backwards compat)
      await db.update(fileReplicas).set({ status: 'ready' }).where(eq(fileReplicas.file_id, id));
    }

    return { status: 'ok' };
  });

  // Get file download nodes
  fastify.get('/files/:id/locate', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = (request as any).user;
    const fileRecord = await db.select().from(files).where(and(eq(files.id, id), eq(files.owner_id, user.id)));
    
    if (fileRecord.length === 0 || fileRecord[0].status !== 'ready') {
      reply.code(404).send({ error: 'File not found or not ready' });
      return;
    }

    // Return the node addresses containing the replica
    const replicas = await db.select().from(fileReplicas).where(and(eq(fileReplicas.file_id, id), eq(fileReplicas.status, 'ready')));
    
    const nodeAddresses = [];
    for (const rep of replicas) {
      const nodeRecord = await db.select().from(nodes).where(eq(nodes.id, rep.node_id));
      if (nodeRecord.length > 0) nodeAddresses.push({ id: rep.node_id, address: nodeRecord[0].address });
    }

    return { file: fileRecord[0], nodes: nodeAddresses };
  });
  
  // Cluster Status (Admin only)
  fastify.get('/cluster', { preValidation: [fastify.requireAdmin] }, async (request) => {
      const allNodes = await db.select().from(nodes);
      return { nodes: allNodes };
  });

  // Get user files
  fastify.get('/files', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = (request as any).user;
    const userFiles = await db.select().from(files).where(eq(files.owner_id, user.id));
    return { files: userFiles };
  });

  try {
    const port = process.env.PORT ? parseInt(process.env.PORT) : 4000;
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`Metadata service listening on ${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

start();
