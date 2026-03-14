# Distributed Cloud Storage System

A robust, horizontally scalable distributed cloud storage demonstration. This project implements sharding, quorum replication, and dynamic node metadata management.

## Project Origin
This system uses a simplified microservice architecture to demonstrate how massive scale distributed platforms (like Amazon S3, Google Cloud Storage, or HDFS) perform data placement, state management, and replication logic underneath the hood.

## Core Features
- **Consistent Hashing**: Intelligently hashes user payload across multiple dynamic storage nodes while ensuring that adding or removing nodes only requires proportional rebalancing.
- **Quorum Read/Write**: Follows W:2 R:2 quorum logic. During write operations, at least 2 nodes must successfully persist the data before the gateway responds with HTTP 200.
- **Decoupled Architecture**: State is distributed. An API Gateway handles user traffic, a Metadata Service handles logical location and database lookups, and Storage Nodes handle raw disk I/O.
- **Beautiful Frontend**: A modern Next.js + Tailwind CSS UI utilizing slick glassmorphism for user interaction and administration visualization.

## Quickstart

Run the cluster with Docker Compose:

```bash
docker-compose up --build
```

You can then view the front end at `http://localhost:3005`.

**Local Endpoints**:
- Frontend: `http://localhost:3005`
- API Gateway: `http://localhost:3000`
- Metadata Service: `http://localhost:4000`
- Storage Nodes: `http://localhost:3001` - `3003`

Log in via the default Frontend interface to register an account. To see cluster status, register a user with the `Administrator` role drop down.
