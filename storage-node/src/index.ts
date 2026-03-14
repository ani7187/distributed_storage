import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fs from 'fs';
import path from 'path';
import util from 'util';
import { pipeline } from 'stream';
import * as dotenv from 'dotenv';
// @ts-ignore
import fetch from 'node-fetch'; // Requires node-fetch or native fetch in node 18+

dotenv.config();

const pump = util.promisify(pipeline);
const fastify = Fastify({ logger: true });

const STORAGE_DIR = process.env.STORAGE_DIR || path.join(__dirname, '../../data');
const METADATA_URL = process.env.METADATA_URL || 'http://localhost:4000';
const NODE_ADDRESS = process.env.NODE_ADDRESS || 'http://localhost:3001';
const CAPACITY_MB = parseInt(process.env.CAPACITY_MB || '10000');

let nodeId: string | null = null;

async function registerNode() {
  try {
    const res = await fetch(`${METADATA_URL}/nodes/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: NODE_ADDRESS, capacity: CAPACITY_MB })
    });
    if (!res.ok) throw new Error(`Registration failed: ${res.statusText}`);
    const data: any = await res.json();
    nodeId = data.id;
    fastify.log.info(`Registered node! ID: ${nodeId}`);
  } catch (err: any) {
    fastify.log.error(`Failed to register with metadata service: ${err.message}`);
    // Retry in 5 seconds
    setTimeout(registerNode, 5000);
  }
}

async function heartbeat() {
  if (!nodeId) return;
  try {
    // calculate used space roughly
    let usedSpace = 0;
    if (fs.existsSync(STORAGE_DIR)) {
      const files = fs.readdirSync(STORAGE_DIR);
      for (const file of files) {
        const stats = fs.statSync(path.join(STORAGE_DIR, file));
        usedSpace += stats.size;
      }
    }
    const usedSpaceMB = Math.floor(usedSpace / (1024 * 1024));

    await fetch(`${METADATA_URL}/nodes/${nodeId}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usedSpace: usedSpaceMB })
    });
  } catch (err) {
    fastify.log.error(`Heartbeat failed: ${(err as any).message}`);
  }
}

async function start() {
  await fastify.register(cors);
  await fastify.register(multipart, { limits: { fileSize: 100 * 1024 * 1024 } }); // 100MB limit

  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
  }

  // Health route
  fastify.get('/health', async () => ({ status: 'ok', nodeId }));

  // Upload file chunk
  fastify.post('/files/:hash', async (request, reply) => {
    const { hash } = request.params as { hash: string };
    const data = await request.file();
    
    if (!data) {
      reply.code(400).send({ error: 'No file uploaded' });
      return;
    }

    const filePath = path.join(STORAGE_DIR, hash);
    try {
      await pump(data.file, fs.createWriteStream(filePath));
      return { status: 'ok', size: fs.statSync(filePath).size };
    } catch (err) {
      fastify.log.error(err);
      reply.code(500).send({ error: 'Failed to write file' });
    }
  });

  // Download file chunk
  fastify.get('/files/:hash', async (request, reply) => {
    const { hash } = request.params as { hash: string };
    const filePath = path.join(STORAGE_DIR, hash);

    if (!fs.existsSync(filePath)) {
      reply.code(404).send({ error: 'File not found' });
      return;
    }

    const stream = fs.createReadStream(filePath);
    return reply.send(stream);
  });

  // Delete file chunk
  fastify.delete('/files/:hash', async (request, reply) => {
    const { hash } = request.params as { hash: string };
    const filePath = path.join(STORAGE_DIR, hash);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return { status: 'deleted' };
  });

  try {
    const port = process.env.PORT ? parseInt(process.env.PORT) : 3001;
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`Storage Node listening on ${port}`);

    // Register with Metadata Service
    await registerNode();

    // Start heartbeat
    setInterval(heartbeat, 15000); // 15 seconds

  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

start();
