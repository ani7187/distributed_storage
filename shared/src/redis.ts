import { createClient } from 'redis';

export const setupRedis = async (url: string) => {
  const client = createClient({ url });
  
  client.on('error', (err) => console.log('Redis Client Error', err));
  
  await client.connect();
  return client;
};

export type RedisClient = Awaited<ReturnType<typeof setupRedis>>;
