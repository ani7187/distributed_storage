import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { setupDb, setupRedis, setupAuth, users } from '@storage/shared';
import { eq } from 'drizzle-orm';
import * as dotenv from 'dotenv';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
// @ts-ignore
import fetch from 'node-fetch';
import FormData from 'form-data';

dotenv.config();

const fastify = Fastify({ logger: true });

const METADATA_URL = process.env.METADATA_URL || 'http://localhost:4000';
const JWT_SECRET = process.env.JWT_SECRET || 'supersecret';

async function start() {
  await fastify.register(cors);
  await fastify.register(multipart, { limits: { fileSize: 100 * 1024 * 1024 } });

  const dbConnectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/storage';
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

  const db = setupDb(dbConnectionString);
  await setupRedis(redisUrl);
  await setupAuth(fastify, JWT_SECRET);

  // --- Auth Routes ---
  fastify.post('/auth/register', async (request, reply) => {
    const { email, password, role } = request.body as any;
    if (!email || !password) return reply.code(400).send({ error: 'Email and password required' });

    const existing = await db.select().from(users).where(eq(users.email, email));
    if (existing.length > 0) return reply.code(400).send({ error: 'User exists' });

    const password_hash = await bcrypt.hash(password, 10);
    const [newUser] = await db.insert(users).values({ email, password_hash, role: role || 'user' }).returning();

    const token = jwt.sign({ id: newUser.id, email: newUser.email, role: newUser.role }, JWT_SECRET, { expiresIn: '1d' });
    return { token, user: { id: newUser.id, email: newUser.email, role: newUser.role } };
  });

  fastify.post('/auth/login', async (request, reply) => {
    const { email, password } = request.body as any;
    const records = await db.select().from(users).where(eq(users.email, email));
    if (records.length === 0) return reply.code(400).send({ error: 'Invalid credentials' });

    const user = records[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return reply.code(400).send({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '1d' });
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  });

  // --- File Routes ---

  fastify.post('/files/upload', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    // @ts-ignore
    const fileData = await request.file();
    if (!fileData) return reply.code(400).send({ error: 'No file' });

    const fileBuffer = await fileData.toBuffer();
    const hash = require('crypto').createHash('sha256').update(fileBuffer).digest('hex');
    const size = fileBuffer.length;

    // 1. Allocate file in metadata service
    const authHeader = request.headers.authorization;
    const allocateRes = await fetch(`${METADATA_URL}/files/allocate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': authHeader! },
      body: JSON.stringify({ filename: fileData.filename, size, hash })
    });

    if (!allocateRes.ok) {
      const err: any = await allocateRes.json();
      return reply.code(allocateRes.status).send(err);
    }

    const { file, nodes } = (await allocateRes.json()) as any;

    // 2. Upload to storage nodes concurrently (Quorum Write)
    const uploadPromises = nodes.map(async (node: any) => {
      const form = new FormData();
      form.append('file', fileBuffer, { filename: fileData.filename });

      const res = await fetch(`${node.address}/files/${hash}`, {
        method: 'POST',
        body: form,
      });
      return res.ok;
    });

    const results = await Promise.allSettled(uploadPromises);
    const successCount = results.filter(r => r.status === 'fulfilled' && r.value === true).length;

    if (successCount >= 2) { // Quorum met
      // Collect the IDs of nodes that succeeded
      const successNodeIds: string[] = [];
      results.forEach((r, i) => {
        if (r.status === 'fulfilled' && r.value === true) {
          successNodeIds.push(nodes[i].id);
        }
      });

      // 3. Mark file as ready, passing which nodes succeeded
      await fetch(`${METADATA_URL}/files/${file.id}/ready`, {
        method: 'POST',
        headers: { 'Authorization': authHeader!, 'Content-Type': 'application/json' },
        body: JSON.stringify({ successNodeIds })
      });
      return { status: 'ok', fileId: file.id };
    } else {
      return reply.code(500).send({ error: 'Failed to meet write quorum' });
    }
  });

  fastify.get('/files/:id', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const authHeader = request.headers.authorization;

    // 1. Locate file
    const locateRes = await fetch(`${METADATA_URL}/files/${id}/locate`, {
      headers: { 'Authorization': authHeader! }
    });

    if (!locateRes.ok) return reply.code(locateRes.status).send(await locateRes.json());
    const { file, nodes } = (await locateRes.json()) as any;

    if (nodes.length === 0) return reply.code(404).send({ error: 'No reachable replicas' });

    // 2. Fetch from first available node, buffer it
    for (const node of nodes) {
      try {
        const fileRes = await fetch(`${node.address}/files/${file.hash}`);
        if (fileRes.ok) {
          const buf = Buffer.from(await fileRes.arrayBuffer());
          // Use RFC 5987 encoding to support non-ASCII filenames (e.g. Armenian, Chinese)
          const encodedName = encodeURIComponent(file.filename).replace(/'/g, '%27');
          reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
          reply.header('Content-Type', fileRes.headers.get('content-type') || 'application/octet-stream');
          reply.header('Content-Length', buf.length);
          return reply.send(buf);
        }
      } catch (e) {
        // Try next node
      }
    }

    return reply.code(500).send({ error: 'Failed to read from any replica' });
  });

  fastify.get('/files', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const authHeader = request.headers.authorization;
    const res = await fetch(`${METADATA_URL}/files`, {
      headers: { 'Authorization': authHeader! }
    });
    return reply.code(res.status).send(await res.json());
  });

  // --- Admin Routes ---
  fastify.get('/admin/cluster', { preValidation: [fastify.requireAdmin] }, async (request, reply) => {
    const authHeader = request.headers.authorization;
    const res = await fetch(`${METADATA_URL}/cluster`, {
      headers: { 'Authorization': authHeader! }
    });
    return reply.code(res.status).send(await res.json());
  });


  try {
    const port = process.env.PORT ? parseInt(process.env.PORT) : 3000;
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`API Gateway listening on ${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

start();
